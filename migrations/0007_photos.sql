-- 메뉴 사진. 파일은 R2 에 있고 여기에는 어디 있는지만 적는다
CREATE TABLE photos (
  store_id      TEXT NOT NULL REFERENCES stores (store_id),
  photo_id      TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('UPLOADING', 'PROCESSING', 'READY', 'REJECTED')),
  content_type  TEXT,
  bytes         INTEGER,                    -- 올리겠다고 한 크기. 다르면 받지 않는다
  cup_height_mm INTEGER,
  path_400      TEXT,                       -- '/photos/…' 는 우리 서버의 주소, 그 밖은 PHOTO_BASE_URL 뒤에 붙인다
  path_1200     TEXT,
  reject_reason TEXT,
  tries         INTEGER NOT NULL DEFAULT 0, -- 다듬기를 해 본 횟수
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER,                    -- 이때까지 올려야 한다
  started_at    INTEGER,                    -- 다듬기 시작한 때. 오래 지나도 안 끝났으면 다시 한다
  finished_at   INTEGER,
  created_by    TEXT,                       -- 올린 사람 (staff_id)
  PRIMARY KEY (store_id, photo_id)
);
CREATE INDEX photos_by_id ON photos (photo_id);
CREATE INDEX photos_waiting ON photos (expires_at) WHERE status = 'UPLOADING';
