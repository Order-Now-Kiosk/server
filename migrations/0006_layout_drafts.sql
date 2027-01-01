-- 배치 시안. 지점마다 하나. 없으면 지금 공개된 배치가 시안이고 그 버전은 1 이다
CREATE TABLE layout_drafts (
  store_id       TEXT PRIMARY KEY REFERENCES stores (store_id),
  draft_revision INTEGER NOT NULL,          -- 저장할 때마다 1씩 는다
  base_version   INTEGER NOT NULL,          -- 이 시안을 저장할 때 공개돼 있던 배치
  restored_from  INTEGER,                   -- 이전 배치를 가져와 아직 안 고쳤으면 그 판 번호
  body           TEXT NOT NULL,
  updated_at     INTEGER NOT NULL,
  updated_by     TEXT                       -- 그때의 이름
);
ALTER TABLE layout_versions ADD COLUMN published_by TEXT;
ALTER TABLE layout_versions ADD COLUMN restored_from INTEGER;
