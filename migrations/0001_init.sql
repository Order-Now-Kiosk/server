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

