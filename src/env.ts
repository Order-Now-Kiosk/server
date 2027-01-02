import type { StoreHub } from './hub/store-hub'

/** wrangler.jsonc 와 .dev.vars 에서 오는 것 */
export interface Env {
  STORE_HUB: DurableObjectNamespace<StoreHub>
  DB: D1Database
  ASSETS: Fetcher
  /** 토큰에 서명하는 비밀 값 */
  TOKEN_SECRET: string
  /** PIN 을 바꿔 적을 때 섞는 비밀 값 */
  PIN_SECRET: string
  /** 매장이 넣은 바깥 서비스의 키를 잠그는 비밀 값 */
  KEYS_SECRET: string
  /** on 이면 체험용: 안내 파일(/ordernow.json)을 주고 체험용 등록 번호를 받는다 */
  DEMO: string
  /** on 이면 직원 화면이 없어도 서버가 접수, 나왔어요, 현금 받기를 대신한다 */
  MOCK_STAFF: string
  /** on 이면 카드를 읽고 몇 초 뒤 서버가 스스로 승인한다. 진짜 돈은 오가지 않는다 */
  MOCK_PAYMENT: string
  /** 메뉴 사진 (R2). 연결하지 않은 서버에서는 사진을 올릴 수 없다 */
  PHOTOS?: R2Bucket
  /** 사진 크기 바꾸기 (Cloudflare Images) */
  IMAGES?: ImagesBinding
  /** 체험 매장 사진의 주소 앞에 붙인다 */
  PHOTO_BASE_URL: string
}

export const isOn = (flag: string | undefined) => flag === 'on'
