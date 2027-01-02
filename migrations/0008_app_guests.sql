-- 휴대폰 앱의 비회원. 회원과 같은 표에 두어 토큰을 새로 받고 끊는 방법을 함께 쓴다. 아이디는 gst_… 이고 phone_hash 가 없다.
-- 앱이 만든 설치 번호는 열쇠나 마찬가지라 그대로 적지 않는다 (src/auth/hash.ts)
ALTER TABLE users ADD COLUMN installation_hash TEXT;
-- 로그인하면 회원의 아이디를 적는다. 비회원일 때 한 주문을 회원이 이어서 본다
ALTER TABLE users ADD COLUMN merged_into TEXT REFERENCES users (user_id);
CREATE UNIQUE INDEX one_guest_per_installation ON users (installation_hash) WHERE installation_hash IS NOT NULL AND merged_into IS NULL;
CREATE INDEX guests_by_member ON users (merged_into) WHERE merged_into IS NOT NULL;
