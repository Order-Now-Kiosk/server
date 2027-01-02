-- 앱이 근처 매장을 찾을 때 쓰는 자리. 모르면 비워 두고, 그 매장은 이름으로만 찾는다.
-- 손님의 위치는 찾을 때만 쓰고 적지 않는다
ALTER TABLE stores ADD COLUMN address TEXT;
ALTER TABLE stores ADD COLUMN lat REAL;
ALTER TABLE stores ADD COLUMN lng REAL;
CREATE INDEX stores_by_place ON stores (lat) WHERE lat IS NOT NULL;
