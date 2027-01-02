-- AI 가 권한 쉬운 이름. 비워 둔 곳에만 적는다. 점장이 이름을 정하면 줄이 지워지면서 함께 없어진다
ALTER TABLE easy_blanks ADD COLUMN proposed TEXT;
ALTER TABLE easy_blanks ADD COLUMN proposed_for TEXT;   -- 그때의 원래 이름. 그 뒤에 이름이 바뀌었으면 권한 것을 버린다. 이것만 있고 proposed 가 비었으면 마땅한 이름을 못 지은 것이다
