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

CREATE TABLE orders (
  order_id        TEXT PRIMARY KEY,
  session_id      TEXT NOT NULL,
  cart_id         TEXT NOT NULL,
  cart_revision   INTEGER NOT NULL,
  channel         TEXT NOT NULL,
  device_id       TEXT,                      -- 키오스크. 휴대폰 앱이면 NULL
  device_label    TEXT,
  fulfillment     TEXT NOT NULL,
  status          TEXT NOT NULL,
  revision        INTEGER NOT NULL,
  total_won       INTEGER NOT NULL CHECK (total_won > 0),
  business_date   TEXT NOT NULL,
  bring_to        TEXT,                      -- 자리로 가져다 달라는 주문이면 '3번 키오스크 옆'
  recall_count    INTEGER NOT NULL DEFAULT 0,
  cancel_reason   TEXT,
  nudges          INTEGER NOT NULL DEFAULT 0, -- 직원 화면에 다시 알린 횟수
  nudge_at        INTEGER,
  created_at      INTEGER NOT NULL,
  paid_at         INTEGER,
  accepted_at     INTEGER,
  ready_at        INTEGER,
  picked_up_at    INTEGER,
  cancelled_at    INTEGER
);
-- 장바구니 하나에 아직 안 낸 주문은 하나뿐
CREATE UNIQUE INDEX one_open_order_per_cart ON orders (cart_id) WHERE status = 'PAYMENT_PENDING';
CREATE INDEX orders_by_status ON orders (status);
-- 주문한 때의 이름과 값을 그대로 베껴 둔다. 나중에 메뉴판이 바뀌어도 주문은 안 바뀐다
CREATE TABLE order_lines (
  order_id           TEXT NOT NULL,
  line_no            INTEGER NOT NULL,
  item_id            TEXT NOT NULL,
  name               TEXT NOT NULL,
  easy_name          TEXT NOT NULL,
  options            TEXT NOT NULL,
  option_labels      TEXT NOT NULL,
  easy_option_labels TEXT NOT NULL,
  ticket_notes       TEXT NOT NULL,          -- 주문서에만 더 찍는 말
  quantity           INTEGER NOT NULL,
  unit_price_won     INTEGER NOT NULL,
  line_amount_won    INTEGER NOT NULL,
  PRIMARY KEY (order_id, line_no)
);

CREATE TABLE payment_attempts (
  attempt_id      TEXT PRIMARY KEY,
  order_id        TEXT NOT NULL,
  method          TEXT NOT NULL,             -- TERMINAL_CARD, APP_CARD, CASH
  status          TEXT NOT NULL,
  revision        INTEGER NOT NULL,
  amount_won      INTEGER NOT NULL CHECK (amount_won > 0),
  terminal_id     TEXT,
  terminal_tx_id  TEXT,
  approval_no     TEXT,
  approved_at     INTEGER,
  card_name       TEXT,
  masked_pan      TEXT,
  decline_code    TEXT,
  created_at      INTEGER NOT NULL,
  read_at         INTEGER,
  unknown_at      INTEGER,
  finished_at     INTEGER
);
-- 가장 중요한 규칙: 한 주문에 살아 있거나 성공한 결제는 하나뿐이다. 코드가 틀려도 데이터베이스가 막는다
CREATE UNIQUE INDEX one_payment_per_order ON payment_attempts (order_id)
  WHERE status IN ('AWAITING_CARD', 'AWAITING_CASH', 'PROCESSING', 'UNKNOWN', 'SUCCEEDED');
-- 단말기 승인 하나를 두 주문에 쓰지 못한다
CREATE UNIQUE INDEX one_use_per_approval ON payment_attempts (terminal_id, terminal_tx_id) WHERE terminal_tx_id IS NOT NULL;
CREATE INDEX attempts_by_order ON payment_attempts (order_id);
CREATE INDEX attempts_by_status ON payment_attempts (status);
-- 맞지 않는 승인. 저절로 고치지 않고 적어 두었다가 매니저가 정한다
CREATE TABLE payment_conflicts (
  conflict_id     TEXT PRIMARY KEY,
  order_id        TEXT NOT NULL,
  attempt_id      TEXT NOT NULL,
  kind            TEXT NOT NULL,             -- DUPLICATE_TX, LATE_APPROVAL, TERMINAL_MISMATCH, AMOUNT_MISMATCH
  amount_won      INTEGER NOT NULL,
  terminal_id     TEXT NOT NULL,
  terminal_tx_id  TEXT,
  approval_no     TEXT,
  approved_at     INTEGER,
  card_name       TEXT,
  masked_pan      TEXT,
  device_label    TEXT,
  status          TEXT NOT NULL,             -- OPEN, CLOSED
  received_at     INTEGER NOT NULL
);

-- 주문 번호. 101 부터 999 까지, 영업일마다 다시 101 부터
CREATE TABLE ticket_counter (business_date TEXT PRIMARY KEY, last_number INTEGER NOT NULL);
CREATE TABLE tickets (
  order_id        TEXT PRIMARY KEY,
  number          INTEGER NOT NULL CHECK (number BETWEEN 101 AND 999),
  counter         TEXT,                      -- 받을 곳
  open            INTEGER NOT NULL           -- 1 이면 아직 안 찾아갔다
);
CREATE UNIQUE INDEX one_open_ticket_per_number ON tickets (number) WHERE open = 1;

CREATE TABLE help_requests (
  help_id         TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,             -- HELP, CASH, BRING, CARD_LEFT
  device_id       TEXT NOT NULL,
  device_label    TEXT NOT NULL,
  session_id      TEXT,
  order_id        TEXT,
  status          TEXT NOT NULL,             -- NEW, COMING, DONE
  revision        INTEGER NOT NULL,
  step            TEXT,
  asked_text      TEXT,                      -- 손님이 한 말. 끝나면 지운다
  amount_won      INTEGER,
  item_count      INTEGER NOT NULL DEFAULT 0,
  assignee_name   TEXT,
  customer_left   INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  claimed_at      INTEGER
);
CREATE UNIQUE INDEX one_help_per_kind ON help_requests (device_id, kind) WHERE status <> 'DONE';
CREATE INDEX help_by_status ON help_requests (status);
CREATE INDEX help_by_session ON help_requests (session_id);

CREATE TABLE stock (target_key TEXT PRIMARY KEY, sold_out INTEGER NOT NULL, until INTEGER);

CREATE TABLE device_state (
  device_id       TEXT PRIMARY KEY,
  label           TEXT NOT NULL,
  app_version     TEXT NOT NULL,
  health          TEXT NOT NULL,
  problem         TEXT NOT NULL,
  revision        INTEGER NOT NULL,
  last_seen_at    INTEGER NOT NULL
);

-- 같은 요청이 두 번 와도 한 번만 하려고 적어 두는 답 (24시간)
CREATE TABLE command_receipts (
  actor_id        TEXT NOT NULL,
  op              TEXT NOT NULL,
  key             TEXT NOT NULL,
  mark            TEXT NOT NULL,             -- 요청 내용. 같은 키로 다른 내용이 오면 KEY_REUSED
  reply           TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (actor_id, op, key)
);
CREATE INDEX receipts_by_time ON command_receipts (created_at);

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
`, `
-- 기기마다 마지막으로 알려 준 "지금 주문을 받는지". 이것과 달라졌을 때만 다시 알린다
CREATE TABLE accepting_told (device_id TEXT PRIMARY KEY, value TEXT NOT NULL);
`, `
CREATE TABLE refunds (
  refund_id       TEXT PRIMARY KEY,
  order_id        TEXT NOT NULL,
  attempt_id      TEXT NOT NULL,
  conflict_id     TEXT,                      -- 맞지 않는 승인을 돌려주는 것이면 있다
  amount_won      INTEGER NOT NULL CHECK (amount_won > 0),
  status          TEXT NOT NULL,             -- PENDING, SUCCEEDED, FAILED
  revision        INTEGER NOT NULL,
  reason          TEXT NOT NULL,
  note            TEXT,
  requested_by    TEXT NOT NULL,             -- 환불한 사람 (staff_id)
  terminal_tx_id  TEXT,                      -- 단말기의 취소 거래 번호
  created_at      INTEGER NOT NULL,
  finished_at     INTEGER
);
-- 한 결제를 두 번 돌려주지 않는다. 코드가 틀려도 데이터베이스가 막는다. 실패한 것만 다시 할 수 있다
CREATE UNIQUE INDEX one_refund_per_attempt ON refunds (attempt_id) WHERE conflict_id IS NULL AND status <> 'FAILED';
CREATE UNIQUE INDEX one_refund_per_conflict ON refunds (conflict_id) WHERE conflict_id IS NOT NULL AND status <> 'FAILED';
CREATE INDEX refunds_by_order ON refunds (order_id);
CREATE INDEX refunds_by_status ON refunds (status);
-- 누가 왜 그렇게 정했는지
ALTER TABLE payment_attempts ADD COLUMN resolved_by TEXT;
ALTER TABLE payment_attempts ADD COLUMN resolved_note TEXT;
ALTER TABLE payment_conflicts ADD COLUMN action TEXT;
ALTER TABLE payment_conflicts ADD COLUMN note TEXT;
ALTER TABLE payment_conflicts ADD COLUMN resolved_by TEXT;
ALTER TABLE payment_conflicts ADD COLUMN closed_at INTEGER;
`, `
-- 하루 정리. 지난 주문이 쌓여도 그날 것만 읽는다
CREATE INDEX orders_by_day ON orders (business_date);
CREATE INDEX refunds_by_finish ON refunds (finished_at);
CREATE INDEX help_by_time ON help_requests (created_at);
`, `
-- 휴대폰 앱의 세션과 주문. 만들 때의 비회원이나 회원 (D1 의 users). 키오스크 것이면 NULL
ALTER TABLE sessions ADD COLUMN owner_id TEXT;
ALTER TABLE sessions ADD COLUMN at_store INTEGER; -- 1 이면 손님이 지금 매장에 있다고 답했다
ALTER TABLE orders ADD COLUMN owner_id TEXT;
`, `
-- 앱의 내 주문과 자주 시킨 메뉴
CREATE INDEX orders_by_owner ON orders (owner_id, order_id) WHERE owner_id IS NOT NULL;
`, `
-- 휴대폰에서 담은 것을 키오스크로 넘기기
-- 키오스크의 NFC 태그에 싣는 일회용 주소 (60초). 지난 것은 새로 만들 때 지운다
CREATE TABLE connect_refs (
  connect_ref     TEXT PRIMARY KEY,
  device_id       TEXT NOT NULL,
  device_label    TEXT NOT NULL,
  expires_at      INTEGER NOT NULL,
  used_at         INTEGER
);
CREATE INDEX connect_refs_by_expiry ON connect_refs (expires_at);
-- 휴대폰이 QR코드로 보이는 일회용 번호 (60초)
CREATE TABLE handoff_codes (
  code            TEXT PRIMARY KEY,
  handoff_id      TEXT NOT NULL,             -- 키오스크가 읽으면 이 번호로 인계를 만든다
  cart_id         TEXT NOT NULL,
  cart_revision   INTEGER NOT NULL,          -- 그 뒤에 장바구니가 바뀌었으면 쓸 수 없다
  text_level      INTEGER,
  expires_at      INTEGER NOT NULL,
  used_at         INTEGER
);
CREATE INDEX handoff_codes_by_expiry ON handoff_codes (expires_at);
CREATE TABLE handoffs (
  handoff_id      TEXT PRIMARY KEY,
  cart_id         TEXT NOT NULL,             -- 앱의 장바구니. 키오스크 세션도 이것을 가리킨다
  owner_id        TEXT NOT NULL,
  device_id       TEXT NOT NULL,
  device_label    TEXT NOT NULL,
  session_id      TEXT,                      -- 받은 키오스크 세션
  status          TEXT NOT NULL,             -- PENDING, CLAIMED, COMPLETED, RELEASED, DECLINED, EXPIRED, CANCELLED
  revision        INTEGER NOT NULL,
  text_level      INTEGER,
  connect_ref     TEXT,                      -- NFC 로 넘겼으면
  code            TEXT,                      -- QR코드로 넘겼으면
  release_asked   INTEGER NOT NULL DEFAULT 0, -- 1 이면 앱이 돌려 달라고 해서 키오스크가 단말기를 거두는 중
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  closed_at       INTEGER
);
-- 장바구니 하나는 한 곳으로만 넘긴다. 결제까지 끝난 것은 다시 넘길 수 없다
CREATE UNIQUE INDEX one_handoff_per_cart ON handoffs (cart_id) WHERE status IN ('PENDING', 'CLAIMED', 'COMPLETED');
CREATE UNIQUE INDEX one_pending_handoff_per_device ON handoffs (device_id) WHERE status = 'PENDING';
CREATE INDEX pending_handoffs ON handoffs (expires_at) WHERE status = 'PENDING';
CREATE UNIQUE INDEX handoffs_by_code ON handoffs (code) WHERE code IS NOT NULL;
ALTER TABLE orders ADD COLUMN handoff_id TEXT;
CREATE INDEX orders_by_handoff ON orders (handoff_id) WHERE handoff_id IS NOT NULL;
CREATE INDEX active_sessions_by_cart ON sessions (cart_id) WHERE status = 'ACTIVE';
`]
