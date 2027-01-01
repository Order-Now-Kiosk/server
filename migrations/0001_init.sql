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

-- 메뉴판과 배치는 판마다 한 줄. 한 번 공개한 판은 바꾸지 않는다
CREATE TABLE catalog_versions (
  store_id     TEXT NOT NULL REFERENCES stores (store_id),
  version      INTEGER NOT NULL,
  body         TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, version)
);
CREATE TABLE layout_versions (
  store_id     TEXT NOT NULL REFERENCES stores (store_id),
  version      INTEGER NOT NULL,
  body         TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, version)
);

