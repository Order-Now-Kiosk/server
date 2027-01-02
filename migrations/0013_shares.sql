-- 가족에게 보낸 조합. 24시간 뒤에 지운다. 누가 보냈는지는 적지 않는다
CREATE TABLE shares (
  code       TEXT PRIMARY KEY,
  store_id   TEXT NOT NULL REFERENCES stores (store_id),
  lines      TEXT NOT NULL,                 -- 메뉴와 고른 것, 보낼 때의 이름과 값
  expires_at INTEGER NOT NULL
);
CREATE INDEX shares_by_expiry ON shares (expires_at);
