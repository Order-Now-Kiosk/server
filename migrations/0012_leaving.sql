-- 탈퇴하는 중이면 시작한 시각. 지우는 동안 새 주문이나 결제가 끼어들지 않게 한다. 30초가 지나면 멈춘 것으로 보고 풀어 준다
ALTER TABLE users ADD COLUMN leaving_at INTEGER;
-- 앱 손님이 다녀간 지점. app_refs 와 달리 저절로 지우지 않아, 탈퇴할 때 찾아갈 곳을 빠뜨리지 않는다
CREATE TABLE app_visits (
  owner_id TEXT NOT NULL,
  store_id TEXT NOT NULL REFERENCES stores (store_id),
  PRIMARY KEY (owner_id, store_id)
) WITHOUT ROWID;
INSERT INTO app_visits (owner_id, store_id) SELECT DISTINCT owner_id, store_id FROM app_refs;
