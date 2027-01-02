-- 회원이 앱에 등록한 카드. 카드 번호는 우리 서버를 지나지 않는다. 결제사가 준 이름과 끝 네 자리만 둔다
CREATE TABLE cards (
  payment_method_id TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users (user_id),
  card_name         TEXT NOT NULL,
  last4             TEXT NOT NULL,
  is_default        INTEGER NOT NULL,
  created_at        INTEGER NOT NULL
);
CREATE INDEX cards_by_user ON cards (user_id, created_at);
CREATE UNIQUE INDEX one_default_card ON cards (user_id) WHERE is_default = 1;

-- 카드 등록 한 번. 결제사 화면에서 마치면 SUCCEEDED 가 되고 카드가 생긴다
CREATE TABLE card_registrations (
  registration_id   TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users (user_id),
  payment_method_id TEXT NOT NULL,          -- 마치면 생길 카드의 번호
  status            TEXT NOT NULL,          -- PENDING, SUCCEEDED, FAILED
  created_at        INTEGER NOT NULL,
  expires_at        INTEGER NOT NULL
);
CREATE INDEX registrations_by_user ON card_registrations (user_id, status);
CREATE INDEX registrations_by_expiry ON card_registrations (expires_at);
