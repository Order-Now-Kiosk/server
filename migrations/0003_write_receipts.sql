-- D1 만 바꾸는 요청을 두 번 하지 않으려고 적어 두는 답 (24시간). 주문에 관한 요청은 StoreHub 가 따로 적는다
CREATE TABLE write_receipts (
  actor_id   TEXT NOT NULL,
  op         TEXT NOT NULL,
  key        TEXT NOT NULL,                 -- Idempotency-Key
  mark       TEXT NOT NULL,                 -- 요청 내용. 같은 키로 다른 내용이 오면 KEY_REUSED
  reply      TEXT,                          -- 아직 하는 중이면 비어 있다
  created_at INTEGER NOT NULL,
  PRIMARY KEY (actor_id, op, key)
);
CREATE INDEX write_receipts_by_time ON write_receipts (created_at);
