-- 메뉴 편집본. 고친 조각만 적고, 안 고친 것은 공개본을 그대로 본다. 공개해야 손님에게 보인다
CREATE TABLE menu_drafts (
  store_id   TEXT NOT NULL REFERENCES stores (store_id),
  part       TEXT NOT NULL CHECK (part IN ('item', 'group', 'categories', 'alternatives')),
  part_id    TEXT NOT NULL,                 -- 메뉴나 선택 묶음의 번호. 종류와 대신 권할 것은 하나뿐이라 ''
  revision   INTEGER NOT NULL,              -- 저장할 때마다 1씩 는다. 한 번도 안 고친 것은 1
  body       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,                 -- 고친 사람 (staff_id)
  PRIMARY KEY (store_id, part, part_id)
);
-- 편집본을 고칠 때마다 는다. 검사하고 공개하는 사이에 누가 더 고쳤는지 본다
ALTER TABLE stores ADD COLUMN menu_edits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE catalog_versions ADD COLUMN published_by TEXT;
