-- 매장 관리 웹에서 고치는 매장 정보. 이름, 지점, 주소, 자리, 사업자등록번호는 이미 있는 칸을 쓴다
ALTER TABLE stores ADD COLUMN address_detail TEXT;
ALTER TABLE stores ADD COLUMN phone TEXT;                                  -- 손님이 매장에 거는 번호
ALTER TABLE stores ADD COLUMN profile_revision INTEGER NOT NULL DEFAULT 1;
