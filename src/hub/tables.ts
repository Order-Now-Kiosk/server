// StoreHub 안의 표(SQLite). 진행 중인 주문과 결제의 원본이다. 지점마다 따로 있다
// 한 번 내보낸 묶음은 고치지 않는다. 바꿀 것은 배열 끝에 새 묶음으로 더한다
export const MIGRATIONS = [`
CREATE TABLE sessions (
  session_id      TEXT PRIMARY KEY,
  cart_id         TEXT NOT NULL,
  channel         TEXT NOT NULL,
  device_id       TEXT,                      -- 키오스크. 휴대폰 앱이면 NULL
  catalog_version INTEGER NOT NULL,
  layout_version  INTEGER NOT NULL,
  status          TEXT NOT NULL,             -- ACTIVE, ENDED, EXPIRED
  end_reason      TEXT,
  created_at      INTEGER NOT NULL,
  last_active_at  INTEGER NOT NULL,
  ended_at        INTEGER
);
CREATE UNIQUE INDEX one_session_per_device ON sessions (device_id) WHERE status = 'ACTIVE';
-- 밀린 일을 찾을 때마다 표 전체를 훑지 않게 한다
CREATE INDEX active_sessions ON sessions (last_active_at) WHERE status = 'ACTIVE';

CREATE TABLE carts (
  cart_id         TEXT PRIMARY KEY,
  session_id      TEXT NOT NULL,
  catalog_version INTEGER NOT NULL,
  fulfillment     TEXT,                      -- DINE_IN, TAKEOUT, 아직 안 골랐으면 NULL
  revision        INTEGER NOT NULL,          -- 바뀔 때마다 1씩 는다
  status          TEXT NOT NULL,             -- OPEN, ORDERED, CLOSED
  last_change     TEXT
);
CREATE TABLE cart_lines (
  line_id         TEXT PRIMARY KEY,
  cart_id         TEXT NOT NULL,
  position        INTEGER NOT NULL,
  item_id         TEXT NOT NULL,
  options         TEXT NOT NULL,
  options_key     TEXT NOT NULL,             -- 같은 메뉴인지 비교하는 값
  quantity        INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  unit_price_won  INTEGER NOT NULL CHECK (unit_price_won >= 0)
);
CREATE UNIQUE INDEX one_line_per_choice ON cart_lines (cart_id, item_id, options_key);
-- 되돌리기(UNDO)에 쓰는 앞뒤 모습
CREATE TABLE cart_actions (
  cart_id         TEXT NOT NULL,
  action_id       TEXT NOT NULL,
  op              TEXT NOT NULL,
  before          TEXT NOT NULL,
  after           TEXT NOT NULL,
  undone          INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (cart_id, action_id)
);

CREATE TABLE stock (target_key TEXT PRIMARY KEY, sold_out INTEGER NOT NULL, until INTEGER);

-- 화면에 알리는 일. seq 순서대로 보내고, 끊겼다 붙으면 그 뒤부터 다시 보낸다 (3일)
CREATE TABLE events (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  type            TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  revision        INTEGER,
  at              INTEGER NOT NULL,
  audience        TEXT NOT NULL,
  data            TEXT NOT NULL
);
CREATE INDEX events_by_entity ON events (entity_id);
`]
