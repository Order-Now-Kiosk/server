/* ‘말로 부르는 다른 이름’을 넣어도 되는가. 매장 편집기와 서버가 이 파일을 함께 쓴다.
   이 파일은 다른 파일을 부르지 않는다. 낱말 목록(voice-hints.json)은 부르는 쪽이 넘긴다.

   catalog  고치는 중인 편집본 {items: [Item], groups: [OptionGroup]}. 모양은 openapi.yaml 과 같다
   target   이름을 넣을 곳. 메뉴면 {item}, 선택지면 {groupId, option}. 아직 저장하지 않은 값을 넘겨도 된다
   hints    voice-hints.json 을 읽은 것 */

export const MAX_ALIASES = 10;
export const MAX_LENGTH = 16;

/** 견줄 때 쓰는 글. 띄어쓰기와 기호를 뺀다. voice.mjs 의 plain 과 같아야 한다(check-contracts 가 본다) */
export const plain = s => (s || '').normalize('NFC').replace(/[^0-9A-Za-z가-힣]/g, '');

/** 저장할 글. 앞뒤 빈칸을 떼고, 이어진 빈칸은 하나로 줄인다. 쉼표와 | 는 CSV 에서 이름을 나누는 기호라 빈칸으로 바꾼다 */
export const clean = s => (s || '').normalize('NFC').replace(/[\s,|]+/g, ' ').trim();

/* 낱말 목록에 있지만 메뉴 이름으로 쓸 만한 말. 넣어도 다른 주문이 바뀌지 않았다 */
const FOOD = ['커피', '음료', '버거', '햄버거', '빵'];

/* 고를 때 쓰는 말. 선택지에는 넣을 수 있고, 메뉴에는 넣을 수 없다 */
const CHOICE = ['많이', '적게', '큰 거', '중간 거', '작은 거', '따뜻한 거', '차가운 거', '시원한 거', '뜨거운 거',
  '단품', '세트', '큰 세트', '얼음', '안 맵게', '덜 맵게', '덜 달게', '매운 거', '안 매운', '순하게', '따뜻하게', '뜨시게', '차갑게',
  '뜨겁게', '시원하게', '크게', '작게', '진하게', '연하게', '달게'];

/* 낱말 목록에 없지만 메뉴에 넣으면 다른 주문이 바뀌는 말. 새로 찾으면 여기에 더한다 */
const MORE = ['전부', '모두', '몽땅', '지금', '오늘', '잠깐만요', '여기서', '어디서', '어떻게', '이렇게', '그렇게', '이랑', '하고',
  '뭐예요', '싫어요', '먹을게요', '인기', '테이크아웃', '배달', '저기요', '도와주세요', '점원', '종업원', '아주머니', '이모',
  '더 주세요', '아무거나', '똑같은 거', '같은 걸로', '조금만', '아이', '카드 결제', '계산이요', '물티슈',
  '와이파이', '비밀번호', '주차장', '휴지', '정수기', '뜨겁게', '시원하게', '크게', '작게', '진하게', '연하게', '달게'];

const last = w => {
  const c = w.at(-1) || '';
  return /[가-힣]/.test(c) ? (c.charCodeAt(0) - 0xac00) % 28 > 0 : /[013678]/.test(c);
};
const quote = (w, closed, open) => `‘${w}’${last(plain(w)) ? closed : open}`;
const names = o => [o.name.replace(/\(.*/, ''), o.easyName, ...(o.aliases || [])].map(plain).filter(Boolean);

/* 손님이 주문할 때 늘 쓰는 말인가 */
function reserved(word, isItem, hints) {
  const w = plain(word), number = Object.values(hints.numbers).flat(), or = list => list.map(plain).join('|');
  const skip = new Set([...FOOD, ...(isItem ? [] : CHOICE)].map(plain));
  const talk = [...hints.say, ...hints.phrases, ...MORE], units = new Set(hints.units.map(plain));
  const known = new Set([...talk, ...Object.values(hints.short).flat(), ...number, ...hints.units, ...hints.cancel, ...hints.filler].map(plain));
  const counted = new RegExp(`^(?:\\d+|${or(number)})(?:${or(hints.units)})$`);   // 두 개, 한 조각, 3잔
  const hit = t => known.has(t) && !skip.has(t) || /^\d+$/.test(t);
  // 선택지는 ‘두 사람’, ‘한 공기’처럼 센 말과 ‘따뜻’처럼 앞부분만 넣은 말을 쓴다. 똑같은 말만 막는다
  if (!isItem) return hit(w) && !counted.test(w);
  // ‘카드로’의 ‘카드’, ‘매장에서’의 ‘매장’처럼 늘 쓰는 말의 앞부분
  if (!skip.has(w) && talk.some(t => [t, ...t.split(' ')].some(x => plain(x).startsWith(w)))) return true;
  if (hit(w) || counted.test(w)) return true;
  // ‘추천 메뉴’, ‘이거 하나’처럼 늘 쓰는 말로만 된 이름. ‘아 아’처럼 한 글자씩 띄운 것과 ‘얼음 컵’의 ‘컵’은 보지 않는다
  const only = list => !list.length || list.some((_, i) => {
    const t = list.slice(0, i + 1).join('');
    return (hit(t) && !units.has(t) || counted.test(t)) && only(list.slice(i + 1));
  }), words = word.split(' ').map(plain).filter(Boolean);
  return words.some(t => t.length > 1) && only(words);
}

/* 막을 까닭. 없으면 null */
function problemOf(word, target, catalog, hints) {
  const w = plain(word), no = (code, message) => ({code, message});
  if (!w) return no('ALIAS_EMPTY', '한글, 영어, 숫자로 적어 주세요.');
  if (target.item && w.length < 2) return no('ALIAS_TOO_SHORT', '한 글자는 말로 못 알아들어요. 두 글자부터 넣어 주세요.');
  if ([...word].length > MAX_LENGTH) return no('ALIAS_TOO_LONG', `${MAX_LENGTH}자까지 넣을 수 있어요.`);
  if (reserved(word, !!target.item, hints)) return no('ALIAS_RESERVED', `${quote(word, '은', '는')} 주문할 때 늘 쓰는 말이라 넣을 수 없어요. 다른 주문까지 잘못 알아들어요.`);
  if (target.option) {
    const same = catalog.groups.find(g => g.groupId === target.groupId)?.options.find(o => o.optionId !== target.option.optionId && names(o).includes(w));
    if (same) return no('ALIAS_TAKEN', [same.name, same.easyName].some(n => plain(n) === w) ? `${quote(word, '은', '는')} 다른 선택지의 이름이라 넣을 수 없어요.` : `${quote(word, '은', '는')} ‘${same.name}’에 이미 있어요. 한쪽에만 넣어 주세요.`);
  }
  return null;
}

/* 넣을 수는 있지만 알려 줄 것. 없으면 null */
function noticeOf(word, target, catalog) {
  const w = plain(word), yes = (code, message) => ({code, message});
  const on = catalog.items.filter(i => i.active !== false && i.itemId !== target.item?.itemId);
  if (target.item) {
    // 이름이 같은 메뉴는 먼저 알린다. 잠시 품절인 메뉴도 센다
    if (on.some(i => [i.name, i.easyName].some(n => plain(n) === w))) return yes('ALIAS_SHARED', `${quote(word, '은', '는')} 다른 메뉴의 이름이에요. 손님이 그렇게 말하면 어느 것인지 물어봐요.`);
    const same = on.filter(i => names(i).includes(w)).map(i => i.name);
    if (same.length) return yes('ALIAS_SHARED', `${same.length > 3 ? `${same[0]} 등 ${same.length}가지` : same.join(', ')}도 ${quote(word, '이라고', '라고')} 불러요. 손님이 그렇게 말하면 어느 것인지 물어봐요.`);
    // 다른 메뉴에서 고르는 말. 콜라와 ‘세트 음료의 콜라’처럼 같은 것을 가리키면 알리지 않는다
    const own = target.item.groupIds || [], me = [target.item.name, target.item.easyName].map(plain);
    const pick = catalog.groups.filter(g => !own.includes(g.groupId) && on.some(i => i.groupIds.includes(g.groupId))).flatMap(g => g.options).find(o => names(o).includes(w) && !names(o).some(n => me.includes(n)));
    return pick ? yes('ALIAS_OPTION', `${quote(word, '은', '는')} 다른 메뉴에서 고를 때도 쓰는 말이에요. 그 메뉴를 시킬 때 잘못 알아들을 수 있어요. 되도록 다른 이름을 넣어 주세요.`) : null;
  }
  const mates = new Set(on.filter(i => i.groupIds.includes(target.groupId)).flatMap(i => i.groupIds));
  const other = catalog.groups.filter(g => g.groupId !== target.groupId && mates.has(g.groupId)).find(g => g.options.some(o => names(o).includes(w)));
  return other ? yes('ALIAS_OPTION', `${quote(word, '은', '는')} ‘${other.name}’에서 고를 때도 쓰는 말이에요. 손님 말을 잘못 알아들을 수 있어요. 되도록 다른 이름을 넣어 주세요.`) : null;
}

/** ‘+ 넣기’를 눌렀을 때. problem 이 있으면 넣지 않는다. notice 는 넣고 나서 칸 아래에 보인다 */
export function checkAlias(input, target, catalog, hints) {
  const word = clean(input), own = target.item || target.option, list = own.aliases || [];
  const problem = problemOf(word, target, catalog, hints)
    || (names(own).includes(plain(word)) ? {code: 'ALIAS_ALREADY', message: '이미 있는 이름이에요.'} : null)
    || (list.length >= MAX_ALIASES ? {code: 'ALIAS_TOO_MANY', message: `${MAX_ALIASES}개까지 넣을 수 있어요. 쓰지 않는 이름을 지우고 넣어 주세요.`} : null);
  return {word, problem, notice: problem ? null : noticeOf(word, target, catalog)};
}

/** 저장하거나 CSV 를 읽을 때 목록을 한꺼번에 본다. aliases 는 다듬고 겹친 것을 뺀 목록이다. problems 가 있으면 저장하지 않는다 */
export function checkAliases(list, target, catalog, hints) {
  const aliases = [], problems = [], notices = [], seen = new Set();
  list.forEach((input, index) => {
    const word = clean(input), problem = problemOf(word, target, catalog, hints);
    if (problem) return problems.push({index, word, ...problem});
    if (seen.has(plain(word))) return;
    seen.add(plain(word)); aliases.push(word);
    const notice = noticeOf(word, target, catalog);
    if (notice) notices.push({word, ...notice});
  });
  if (aliases.length > MAX_ALIASES) problems.push({index: MAX_ALIASES, word: aliases[MAX_ALIASES], code: 'ALIAS_TOO_MANY', message: `${MAX_ALIASES}개까지 넣을 수 있어요.`});
  return {aliases, problems, notices};
}
