// D1 을 바꾼 뒤 Worker 가 StoreHub 에 시키는 일. 화면이 부를 수 있는 API 가 아니다 (src/worker/hub.ts 의 tellHub)
import { fail } from '../lib/errors'
import { tellAccepting } from './accepting'
import type { HubContext, HubHandler } from './context'
import { myOrder, ticketOf } from './order-store'

/** 이제 없는 기기의 상태는 지우고, 바뀐 이름을 따라 적는다 */
function syncDevices(x: HubContext): void {
  const devices = x.store.devices
  x.sql.run('DELETE FROM device_state WHERE device_id NOT IN (SELECT value FROM json_each(?))', JSON.stringify(devices.map(d => d.deviceId)))
  for (const d of devices) x.sql.run('UPDATE device_state SET label = ?2 WHERE device_id = ?1 AND label <> ?2', d.deviceId, d.label)
}

export const noticeHandlers = {
  /** 매장 설정이나 기기가 바뀌었다 */
  storeChanged(x) {
    syncDevices(x)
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
