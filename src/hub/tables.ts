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

`]
