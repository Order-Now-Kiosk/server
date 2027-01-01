-- 매장 설정을 계약(StoreSettings)과 같은 모양으로 적는다. 고칠 때마다 settings_revision 이 1씩 는다
ALTER TABLE stores ADD COLUMN settings_revision INTEGER NOT NULL DEFAULT 1;

UPDATE stores SET settings = json_remove(json_set(settings,
  '$.flags', json_object(
    'voice',     json(CASE WHEN json_extract(settings, '$.capabilities.voice')     THEN 'true' ELSE 'false' END),
    'handoff',   json(CASE WHEN json_extract(settings, '$.capabilities.handoff')   THEN 'true' ELSE 'false' END),
    'camera',    json(CASE WHEN json_extract(settings, '$.capabilities.camera')    THEN 'true' ELSE 'false' END),
    'newLayout', json(CASE WHEN json_extract(settings, '$.capabilities.newLayout') THEN 'true' ELSE 'false' END)),
  '$.preorderEnabled',   json(CASE WHEN json_extract(settings, '$.capabilities.preorder')   THEN 'true' ELSE 'false' END),
  '$.appPaymentEnabled', json(CASE WHEN json_extract(settings, '$.capabilities.appPayment') THEN 'true' ELSE 'false' END),
  '$.cashEnabled',       json(CASE WHEN json_extract(settings, '$.capabilities.cash')       THEN 'true' ELSE 'false' END)
), '$.capabilities') WHERE json_type(settings, '$.capabilities') = 'object';
