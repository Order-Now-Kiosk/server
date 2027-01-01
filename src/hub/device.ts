// 기기가 60초마다 보내는 상태 보고
import { fail } from '../lib/errors'
import { iso, MINUTE } from '../lib/time'
import { accepting } from './accepting'
import type { HubContext, HubHandler } from './context'
import { checkVersion, MIN_APP_VERSION } from './version'

export type Problem = 'NONE' | 'OFFLINE' | 'TERMINAL' | 'PRINTER' | 'PAPER_OUT' | 'PAPER_LOW' | 'NFC' | 'QR'
export interface DeviceStateRow { device_id: string; label: string; app_version: string; problem: Problem; revision: number; last_seen_at: number }
/** 3번 빠지면 꺼진 것으로 본다 */
export const OFFLINE_MS = 3 * MINUTE

interface Health { appVersion: string; terminal?: string; printer?: string; nfc?: string; qr?: string }
function problemOf(h: Health): Problem {
  if (h.terminal === 'ERROR') return 'TERMINAL'
  if (h.printer === 'ERROR') return 'PRINTER'
  if (h.printer === 'PAPER_OUT' || h.printer === 'PAPER_LOW') return h.printer
  return h.nfc === 'ERROR' ? 'NFC' : h.qr === 'ERROR' ? 'QR' : 'NONE'
}
/** 고장이 나거나 나아졌을 때만 직원 화면에 알린다 */
export function setProblem(x: HubContext, d: DeviceStateRow, problem: Problem): void {
  if (d.problem === problem) return
  x.sql.update('device_state', { device_id: d.device_id }, { problem, revision: d.revision + 1 })
  x.emit('device.health', d.device_id, d.revision + 1, ['staff'], { deviceId: d.device_id, deviceLabel: d.label, online: problem !== 'OFFLINE', problem })
}

export const deviceHandlers = {
  reportHealth(x, { params, body }) {
    const device = x.actor, h = body as Health
    if (device.kind !== 'DEVICE' || params.deviceId !== device.id) return fail('FORBIDDEN')
    checkVersion(x.client)
    x.sql.run(
      `INSERT INTO device_state (device_id, label, app_version, health, problem, revision, last_seen_at) VALUES (?1, ?2, ?3, ?4, 'NONE', 0, ?5)
       ON CONFLICT (device_id) DO UPDATE SET label = ?2, app_version = ?3, health = ?4, last_seen_at = ?5`,
      device.id, device.label, h.appVersion, JSON.stringify({ terminal: h.terminal, printer: h.printer, nfc: h.nfc, qr: h.qr }), x.now,
    )
    setProblem(x, x.sql.one<DeviceStateRow>('SELECT * FROM device_state WHERE device_id = ?', device.id)!, problemOf(h))
    const now = accepting(x, device)
    x.sql.run('INSERT INTO accepting_told (device_id, value) VALUES (?, ?) ON CONFLICT (device_id) DO NOTHING', device.id, JSON.stringify(now))
    return [200, {
      serverTime: iso(x.now), capabilities: x.capabilities, accepting: now, baseLevel: x.store.settings.baseLevel,
      catalogVersion: x.store.catalogVersion, layoutVersion: x.store.layoutVersion, minAppVersion: MIN_APP_VERSION, updateWindow: '23:00-05:00',
      voice: { stt: 'DEVICE', nlu: 'CLOUD', modelVersion: null, modelUrl: null, modelSha256: null },
    }]
  },
} satisfies Record<string, HubHandler>
