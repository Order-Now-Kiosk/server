-- 휴대폰 번호로 로그인. 점주, 직원, 손님이 같은 로그인을 쓴다.
-- 전화번호는 그대로 적지 않는다. 비밀 값과 섞어 되돌릴 수 없게 바꾼 것(phone_hash)으로만 찾는다 (src/auth/hash.ts)

CREATE TABLE users (
  user_id      TEXT PRIMARY KEY,
  phone_hash   TEXT UNIQUE,
  screen_level INTEGER CHECK (screen_level BETWEEN 1 AND 4),
  login_epoch  INTEGER NOT NULL DEFAULT 1,  -- 1 올리면 그 사람이 들고 있던 토큰이 모두 끝난다
  created_at   INTEGER NOT NULL
);

-- 이 번호로 로그인하면 이 직원이다. 컴퓨터에서 매장 관리를 여는 사람만 적는다
ALTER TABLE staff_members ADD COLUMN phone_hash TEXT;
CREATE UNIQUE INDEX one_staff_per_phone ON staff_members (store_id, phone_hash) WHERE phone_hash IS NOT NULL;
CREATE INDEX staff_by_phone ON staff_members (phone_hash);

-- 문자로 보낸 번호. 3분 동안, 다섯 번까지 눌러 볼 수 있다
CREATE TABLE auth_challenges (
  challenge_id TEXT PRIMARY KEY,
  phone_hash   TEXT NOT NULL,
  code_hash    TEXT NOT NULL,
  tries        INTEGER NOT NULL DEFAULT 0,
  start_key    TEXT NOT NULL UNIQUE,        -- 문자를 보내 달라는 요청의 Idempotency-Key
  verify_key   TEXT,                        -- 로그인을 마친 요청의 Idempotency-Key
  expires_at   INTEGER NOT NULL,
  used_at      INTEGER
);
CREATE INDEX challenges_by_time ON auth_challenges (expires_at);

-- 새 토큰을 받을 때 쓰는 긴 토큰. 한 번 쓰면 새것으로 바뀐다
CREATE TABLE refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (user_id),
  family     TEXT NOT NULL,                 -- 로그인 한 번에서 이어진 토큰은 모두 같다
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  next_hash  TEXT                           -- 이것을 쓰고 받은 새 토큰
);
CREATE INDEX tokens_by_family ON refresh_tokens (family);
CREATE INDEX tokens_by_time ON refresh_tokens (expires_at);

-- 정해진 시간에 몇 번 했는지. 문자를 마구 보내거나 번호를 마구 눌러 보는 것을 막는다
CREATE TABLE rate_limits (
  name       TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  count      INTEGER NOT NULL
);
