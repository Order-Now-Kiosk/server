// 실시간 알림(WebSocket). 규칙은 contracts/events.json
import type { DeviceActor } from '../auth/actor'
import type { DeviceKind } from '../auth/token'
import { iso, MINUTE } from '../lib/time'
import type { HubContext } from './context'
import { helpView, type HelpRow } from './help'
import { board } from './order'
import { refundsToSend } from './order-store'
import type { Sql } from './sql'
import { soldOutList } from './stock'

/** 연결마다 적어 두는 것. StoreHub 가 잠들었다 깨도 남아 있다 */
export interface SocketNote { deviceId: string; deviceKind: DeviceKind; /** 토큰이 끝나는 때 */ exp: number; /** 여기까지 보냈다 */ cursor: number }
export const noteOf = (ws: WebSocket) => ws.deserializeAttachment() as SocketNote

interface EventRow { seq: number; type: string; entity_id: string; revision: number | null; at: number; audience: string; data: string }
/** 기기에 시킨 일은 이만큼 지나면 버린다. 한참 뒤에 켜진 키오스크가 옛 번호표를 뽑지 않게 한다 */
const COMMAND_MS = 2 * MINUTE
/** 이보다 많이 밀렸으면 하나씩 보내지 않고 지금 모습(snapshot)을 한 번에 준다 */
const REPLAY_LIMIT = 1000

const lastSeq = (sql: Sql) => sql.one<{ seq: number | null }>('SELECT MAX(seq) AS seq FROM events')?.seq ?? 0
const audienceOf = (n: SocketNote) =>
  n.deviceKind === 'KIOSK' ? ['kiosk', `kiosk:${n.deviceId}`] : n.deviceKind === 'DISPLAY' ? ['display'] : ['staff', `staff:${n.deviceId}`]

function snapshot(x: HubContext, device: DeviceActor): unknown {
  if (device.deviceKind === 'STAFF_TABLET') return { role: 'STAFF_TABLET', snapshot: {} }
  if (device.deviceKind === 'DISPLAY') return { role: 'DISPLAY', snapshot: board(x) }
  const help = x.sql.one<HelpRow>("SELECT * FROM help_requests WHERE device_id = ? AND status <> 'DONE' ORDER BY created_at LIMIT 1", device.id)
  return {
    role: 'KIOSK',
    snapshot: { handoff: null, helpRequest: help && helpView(help, false), refunds: refundsToSend(x, device.id), soldOut: soldOutList(x.sql).map(s => s.targetKey) },
  }
}

/** 막 붙은 화면에 처음 보낼 것. after 는 그 화면이 마지막으로 받은 seq */
export function welcome(x: HubContext, ws: WebSocket, device: DeviceActor, after: number | null): void {
  const last = lastSeq(x.sql), oldest = x.sql.one<{ seq: number | null }>('SELECT MIN(seq) AS seq FROM events')?.seq ?? last + 1
  const canReplay = after !== null && after <= last && after >= oldest - 1 && last - after <= REPLAY_LIMIT
  const note: SocketNote = { deviceId: device.id, deviceKind: device.deviceKind, exp: device.exp, cursor: canReplay ? after : last }
  if (!canReplay) {
    ws.send(JSON.stringify({ seq: last, type: 'snapshot', entityId: x.store.storeId, revision: null, at: iso(x.now), data: snapshot(x, device) }))
  }
  ws.serializeAttachment(note)
}

/** 저장된 알림 가운데 아직 안 보낸 것을 보낸다 */
export function broadcast(sql: Sql, sockets: WebSocket[]): void {
  if (!sockets.length) return
  const last = lastSeq(sql), behind = sockets.map(ws => ({ ws, note: noteOf(ws) })).filter(s => s.note.cursor < last)
  if (!behind.length) return
  const events = sql.all<EventRow>("SELECT * FROM events WHERE seq > ? AND NOT (type = 'device.command' AND at < ?) ORDER BY seq", Math.min(...behind.map(s => s.note.cursor)), Date.now() - COMMAND_MS)
    .map(e => ({ seq: e.seq, audience: JSON.parse(e.audience) as string[], text: `{"seq":${e.seq},"type":${JSON.stringify(e.type)},"entityId":${JSON.stringify(e.entity_id)},"revision":${e.revision},"at":"${iso(e.at)}","data":${e.data}}` }))
  for (const { ws, note } of behind) {
    const mine = audienceOf(note)
    try {
      for (const e of events) if (e.seq > note.cursor && e.audience.some(a => mine.includes(a))) ws.send(e.text)
      ws.serializeAttachment({ ...note, cursor: last })
    } catch {
      /* 막 끊긴 연결이다. 다시 붙으면 그 뒤부터 받는다 */
    }
  }
}
