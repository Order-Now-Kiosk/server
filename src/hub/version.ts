import { fail } from '../lib/errors'

/** 이보다 낮은 화면은 받지 않는다 */
export const MIN_APP_VERSION = '1.0.0'

/** 'kiosk/1.2.0' 이 너무 오래된 것이면 UPGRADE_REQUIRED */
export function checkVersion(client: string): void {
  const have = client.split('/')[1]!.split('.').map(Number), need = MIN_APP_VERSION.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (have[i]! > need[i]!) return
    if (have[i]! < need[i]!) fail('UPGRADE_REQUIRED')
  }
}
