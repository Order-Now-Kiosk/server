-- 여러 지점이 함께 쓰는 자료(D1). 진행 중인 주문과 결제는 여기 없고 StoreHub 안에 있다 (src/hub/tables.ts)

CREATE TABLE stores (
  store_id        TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  branch          TEXT NOT NULL,
  business_no     TEXT NOT NULL,
  settings        TEXT NOT NULL,            -- 영업시간, 켜 둔 기능 (JSON)
  catalog_version INTEGER NOT NULL,         -- 지금 공개된 메뉴판
  layout_version  INTEGER NOT NULL          -- 지금 공개된 배치
);

-- 메뉴판과 배치는 판마다 한 줄. 한 번 공개한 판은 바꾸지 않는다
CREATE TABLE catalog_versions (
  store_id     TEXT NOT NULL REFERENCES stores (store_id),
  version      INTEGER NOT NULL,
  body         TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, version)
);
CREATE TABLE layout_versions (
  store_id     TEXT NOT NULL REFERENCES stores (store_id),
  version      INTEGER NOT NULL,
  body         TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, version)
);

CREATE TABLE staff_members (
  staff_id     TEXT PRIMARY KEY,
  store_id     TEXT NOT NULL REFERENCES stores (store_id),
  display_name TEXT NOT NULL,
  role         TEXT NOT NULL CHECK (role IN ('STAFF', 'MANAGER', 'OWNER')),
  pin_hash     TEXT NOT NULL,               -- PIN 그대로는 적지 않는다
  active       INTEGER NOT NULL DEFAULT 1,
  pin_fails    INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX staff_by_store ON staff_members (store_id);

-- 기기를 등록할 때 누르는 번호. 한 번 쓰면 닫힌다
CREATE TABLE device_codes (
  code        TEXT PRIMARY KEY,
  store_id    TEXT NOT NULL REFERENCES stores (store_id),
  kind        TEXT NOT NULL CHECK (kind IN ('KIOSK', 'STAFF_TABLET', 'DISPLAY')),
  label       TEXT,
  place       TEXT,
  terminal_id TEXT,
  reusable    INTEGER NOT NULL DEFAULT 0,   -- 체험용 번호. DEMO=on 일 때만 여러 번 쓸 수 있다
  expires_at  INTEGER,
  used_at     INTEGER
);

CREATE TABLE devices (
  device_id     TEXT PRIMARY KEY,
  store_id      TEXT NOT NULL REFERENCES stores (store_id),
  kind          TEXT NOT NULL CHECK (kind IN ('KIOSK', 'STAFF_TABLET', 'DISPLAY')),
  label         TEXT NOT NULL,
  place         TEXT,
  terminal_id   TEXT,
  public_key    TEXT NOT NULL,              -- x.y (base64url). 개인키는 기기 밖으로 나오지 않는다
  app_version   TEXT,
  paused        INTEGER NOT NULL DEFAULT 0,
  registered_at INTEGER NOT NULL,
  register_key  TEXT NOT NULL UNIQUE,       -- 등록 요청의 Idempotency-Key
  register_mark TEXT NOT NULL,              -- 그 요청의 내용 (같은 키로 다른 내용을 보냈는지 본다)
  revoked_at    INTEGER
);
CREATE UNIQUE INDEX one_device_per_key ON devices (store_id, kind, public_key) WHERE revoked_at IS NULL;

-- 토큰을 달라고 할 때 쓴 일회용 값. 같은 서명을 두 번 쓰지 못하게 한다
CREATE TABLE device_nonces (
  device_id  TEXT NOT NULL,
  nonce      TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, nonce)
);
