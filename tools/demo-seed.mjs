// 체험용 매장 세 곳의 자료. npm run db:seed 와 시험(test/)이 함께 쓴다.
// 돌려주는 것: [{sql, values}] 를 차례로 실행하면 된다. 여러 번 실행해도 같다.

export const DEMO_CODES = { coffee: '11111111', burger: '22222222', korean: '33333333' }
export const DEMO_PIN = '000000'
/** 매장 관리에 로그인하는 전화번호. 세 지점에서 모두 같은 사람이다. 문자 번호는 늘 123456 (src/providers/sms.ts) */
export const DEMO_PHONES = { OWNER: '01000000000', MANAGER: '01000000001', STAFF: '01000000002' }

/* 밤에 시험해도 막히지 않게 늘 열어 둔다. 여는 시각과 닫는 시각이 같으면 하루 내내다 */
const ALWAYS_OPEN = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(day => [day, [['00:00', '00:00']]]))

/** PDF 1차 범위: 카드와 현금만 켠다. 말로 주문·이어서 주문·앱 결제·미리 주문은 그 단계에서 켠다 */
const SETTINGS = {
  businessDayStart: '05:00',
  hours: ALWAYS_OPEN,
  closedDates: [],
  pickupLabel: '2번 창구',
  baseLevel: 1,
  paused: false,
  flags: { voice: false, handoff: false, camera: false, newLayout: false },
  preorderEnabled: false,
  appPaymentEnabled: false,
  cashEnabled: true,
}

/* 아이디 모양(접두어_ULID)은 지키되 늘 같은 값이 되게 정해 둔다 */
const STAFF = [
  ['00000000000000000000000001', '김직원', 'STAFF'],
  ['00000000000000000000000002', '박점장', 'MANAGER'],
  ['00000000000000000000000003', '최점주', 'OWNER'],
]
/** 지어낸 자리. 앱이 근처 매장을 찾을 때 쓴다 */
const PLACES = {
  coffee: ['서울 중구 세종대로 1길 10', 37.5665, 126.978],
  burger: ['서울 중구 세종대로 1길 12', 37.5671, 126.9786],
  korean: ['서울 중구 세종대로 1길 14', 37.5678, 126.9792],
}
const STORE_MARK = { coffee: 'C', burger: 'B', korean: 'K' }

/** PIN 과 전화번호는 그대로 적지 않는다. 비밀 값과 섞어 되돌릴 수 없게 바꾼 것만 적는다 (src/auth/hash.ts 와 같은 계산) */
async function keyedHash(secret, text) {
  const utf8 = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mark = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(text)))
  return [...mark].map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function demoSeed(seeds, pinSecret, now) {
  const out = []
  for (const [storeId, seed] of Object.entries(seeds)) {
    const { layout, ...catalog } = seed
    out.push({
      sql: 'INSERT INTO stores (store_id, name, branch, business_no, settings, catalog_version, layout_version, address, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (store_id) DO UPDATE SET settings = excluded.settings, settings_revision = settings_revision + 1, catalog_version = excluded.catalog_version, layout_version = excluded.layout_version, address = excluded.address, lat = excluded.lat, lng = excluded.lng',
      values: [storeId, seed.name, seed.branch, '000-00-00000', JSON.stringify(SETTINGS), seed.catalogVersion, layout.layoutVersion, ...PLACES[storeId]],
    })
    /* 처음 메뉴판으로 돌아가므로 고치던 것도 버린다 */
    out.push({ sql: 'DELETE FROM menu_drafts WHERE store_id = ?', values: [storeId] }, { sql: 'DELETE FROM layout_drafts WHERE store_id = ?', values: [storeId] })
    out.push({
      sql: 'INSERT INTO catalog_versions (store_id, version, body, published_at) VALUES (?, ?, ?, ?) ON CONFLICT (store_id, version) DO UPDATE SET body = excluded.body',
      values: [storeId, seed.catalogVersion, JSON.stringify(catalog), now],
    })
    out.push({
      sql: 'INSERT INTO layout_versions (store_id, version, body, published_at) VALUES (?, ?, ?, ?) ON CONFLICT (store_id, version) DO UPDATE SET body = excluded.body',
      values: [storeId, layout.layoutVersion, JSON.stringify(layout), now],
    })
    /* 메뉴에서 뺐던 사진을 다시 고를 수 있게 적어 둔다 */
    for (const p of seed.photos) {
      out.push({
        sql: "INSERT INTO photos (store_id, photo_id, status, path_400, path_1200, cup_height_mm, created_at) VALUES (?, ?, 'READY', ?, ?, ?, ?) ON CONFLICT (store_id, photo_id) DO NOTHING",
        values: [storeId, p.photoId, p.url400, p.url1200, p.cupHeightMm, now],
      })
    }
    for (const [kind, code] of [['KIOSK', DEMO_CODES[storeId]], ['STAFF_TABLET', DEMO_CODES[storeId].slice(0, 7) + '8'], ['DISPLAY', DEMO_CODES[storeId].slice(0, 7) + '9']]) {
      out.push({
        sql: 'INSERT INTO device_codes (code, store_id, kind, label, place, terminal_id, reusable, expires_at, used_at) VALUES (?, ?, ?, NULL, NULL, NULL, 1, NULL, NULL) ON CONFLICT (code) DO NOTHING',
        values: [code, storeId, kind],
      })
    }
    for (const [tail, name, role] of STAFF) {
      const staffId = `stf_${tail.slice(0, 20)}${STORE_MARK[storeId]}${tail.slice(21)}`
      out.push({
        sql: 'INSERT INTO staff_members (staff_id, store_id, display_name, role, pin_hash, phone_hash, active, pin_fails, locked_until) VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0) ON CONFLICT (staff_id) DO UPDATE SET pin_hash = excluded.pin_hash, phone_hash = excluded.phone_hash, pin_fails = 0, locked_until = 0',
        values: [staffId, storeId, name, role, await keyedHash(pinSecret, `${staffId}:${DEMO_PIN}`), await keyedHash(pinSecret, `phone:${DEMO_PHONES[role]}`)],
      })
    }
  }
  return out
}
