-- 쉬운 이름을 비워 둔 곳. 여기 있으면 손님에게는 원래 이름이 보이고, 매장이 아직 정하지 않은 것이다.
-- 쉬운 이름 자체는 편집본(menu_drafts)의 easyName 에 있다
CREATE TABLE easy_blanks (
  store_id   TEXT NOT NULL REFERENCES stores (store_id),
  source_key TEXT NOT NULL,                 -- item:latte, category:latte, option:size:l
  PRIMARY KEY (store_id, source_key)
) WITHOUT ROWID;
