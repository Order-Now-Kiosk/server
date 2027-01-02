-- 매장이 넣은 AI(OpenAI) 키. 그대로 두지 않고 서버의 비밀 값(KEYS_SECRET)으로 잠가서 둔다. 화면에는 끝 네 자리만 보인다
CREATE TABLE ai_keys (
  store_id   TEXT PRIMARY KEY REFERENCES stores (store_id),
  sealed     TEXT NOT NULL,
  last4      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
