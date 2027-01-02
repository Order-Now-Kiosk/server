// D1 을 바꾼 뒤 Worker 가 StoreHub 에 시키는 일. 화면이 부를 수 있는 API 가 아니다 (src/worker/hub.ts 의 tellHub)
import { fail } from '../lib/errors'
import { tellAccepting } from './accepting'
import type { HubContext, HubHandler } from './context'
import { dropDevices } from './handoff'
import { myOrder, ticketOf } from './order-store'
import { soldOutList } from './stock'

/** 이제 없는 기기의 상태는 지우고, 바뀐 이름을 따라 적는다 */
function syncDevices(x: HubContext): void {
  const devices = x.store.devices
  x.sql.run('DELETE FROM device_state WHERE device_id NOT IN (SELECT value FROM json_each(?))', JSON.stringify(devices.map(d => d.deviceId)))
  for (const d of devices) x.sql.run('UPDATE device_state SET label = ?2 WHERE device_id = ?1 AND label <> ?2', d.deviceId, d.label)
  dropDevices(x, devices.map(d => d.deviceId))
}

const flagsOf = ({ capabilities: { voice, handoff, camera, newLayout } }: HubContext) => ({ voice, handoff, camera, newLayout })
/** 기능을 켜거나 껐으면 알린다. 처음이면 적어 두기만 한다 */
export function tellFlags(x: HubContext): void {
  const flags = flagsOf(x), now = JSON.stringify(flags), before = x.sql.meta('flags')
  if (before === now) return
  x.sql.setMeta('flags', now)
  if (before !== null) x.emit('flags.changed', 'flags', null, ['kiosk', 'staff'], flags)
}

/** 메뉴판이나 배치가 새로 나왔으면 알린다. 처음이면 적어 두기만 한다 */
export function tellVersions(x: HubContext): void {
  for (const [kind, version, audience] of [['catalog', x.store.catalogVersion, ['kiosk', 'staff', 'app']], ['layout', x.store.layoutVersion, ['kiosk']]] as const) {
    const before = x.sql.meta(`${kind}Version`)
    if (before === String(version)) continue
    x.sql.setMeta(`${kind}Version`, String(version))
    if (before !== null) x.emit(`${kind}.published`, kind, version, [...audience], { [`${kind}Version`]: version })
  }
}
/** 새 메뉴판에서 사라진 것의 품절 표시를 지운다 */
function dropOldStock(x: HubContext): void {
  const stock = soldOutList(x.sql)
  if (!stock.length) return
  const { items, groups } = x.catalog(), keys = new Set([...items.map(i => `item:${i.itemId}`), ...groups.flatMap(g => g.options.map(o => `option:${g.groupId}:${o.optionId}`))])
  for (const s of stock) if (!keys.has(s.targetKey)) x.sql.run('DELETE FROM stock WHERE target_key = ?', s.targetKey)
}

export const noticeHandlers = {
  /** 매장 설정, 기기, 메뉴판, 배치가 바뀌었다 */
  storeChanged(x) {
    syncDevices(x)
    tellFlags(x)
    tellVersions(x)
    dropOldStock(x)
    tellAccepting(x)
    return [200]
  },
  /** 키오스크 한 대에 시킨다. 끊겨 있으면 2분 안에 다시 붙었을 때 간다 */
  sendCommand(x, { body }) {
    const { deviceId, type, orderId } = body as { deviceId: string; type: 'REPRINT' | 'RESTART'; orderId: string | null }
    /* 번호가 나온 주문만 다시 뽑을 수 있다 */
    if (type === 'REPRINT' && !ticketOf(x, myOrder(x, orderId!).order_id)) fail('ORDER_STATE')
    const commandId = x.id('cmd')
    x.emit('device.command', commandId, null, [`kiosk:${deviceId}`], { commandId, type, orderId })
    return [202]
  },
} satisfies Record<string, HubHandler>
export type Notice = keyof typeof noticeHandlers
