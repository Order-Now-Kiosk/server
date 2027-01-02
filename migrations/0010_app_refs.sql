-- 앱 손님의 세션, 장바구니, 주문이 어느 매장의 것이고 누구 것인지. 원본은 그 매장의 StoreHub 에 있다.
-- 앱은 주소에 매장을 적지 않고 번호만 보낼 때가 많아서, 물어볼 StoreHub 를 여기서 찾는다
CREATE TABLE app_refs (
  ref_id     TEXT PRIMARY KEY,              -- ses_…, crt_…, ord_…
  store_id   TEXT NOT NULL REFERENCES stores (store_id),
  owner_id   TEXT NOT NULL,                 -- 만들 때의 비회원이나 회원. 비회원이 회원이 되면 users.merged_into 로 이어 본다
  created_at INTEGER NOT NULL,
  expires_at INTEGER                        -- 세션과 장바구니만. 지나면 지운다
);
CREATE INDEX app_refs_by_owner ON app_refs (owner_id, created_at);
CREATE INDEX app_refs_by_expiry ON app_refs (expires_at) WHERE expires_at IS NOT NULL;
