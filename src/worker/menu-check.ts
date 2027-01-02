// 메뉴판과 배치를 손님에게 내보내도 되는지 본다. 걸리는 것이 있어도 초안은 저장되고, 공개만 막는다
import type { Alternative, Catalog, Category, ErrorCode, Item, Layout, OptionGroup, Options, VisibleWhen } from '../generated/schema'
import type { FieldError } from '../lib/validate'

const problem = (field: string, code: ErrorCode, message: string): FieldError => ({ field, code, message })
const byId = <T>(list: T[], id: (v: T) => string) => new Map(list.map(v => [id(v), v]))

/* ── 저장할 때. 모양이 잘못돼 편집본에 둘 수도 없는 것 ── */
/** 품절 번호(item:…, option:…:…)에 들어가므로 이 글자만 쓸 수 있다 */
const ID = /^[a-z0-9_-]{1,64}$/
/** 잘못 누른 0 이 더 붙어도 큰돈이 되지 않게 한다 */
const MAX_WON = 10_000_000
const badId = (field: string, id: string) => (ID.test(id) ? [] : [problem(field, 'INVALID_REQUEST', '영어 소문자, 숫자, _ 와 - 로 64자까지 적을 수 있어요')])
const badPrice = (field: string, won: number) => (won <= MAX_WON ? [] : [problem(field, 'INVALID_REQUEST', '1,000만 원까지 적을 수 있어요')])
const twice = (field: (i: number) => string, ids: string[]) =>
  ids.flatMap((id, i) => (ids.indexOf(id) < i ? [problem(field(i), 'INVALID_REQUEST', `두 번 들어 있어요 (${id})`)] : []))

export const itemErrors = (i: Item) => [...badId('itemId', i.itemId), ...badPrice('priceWon', i.priceWon), ...twice(n => `groupIds[${n}]`, i.groupIds)]
export const groupErrors = (g: OptionGroup) => [
  ...badId('groupId', g.groupId), ...g.options.flatMap((o, n) => [...badId(`options[${n}].optionId`, o.optionId), ...badPrice(`options[${n}].priceDeltaWon`, o.priceDeltaWon)]),
  ...twice(n => `options[${n}].optionId`, g.options.map(o => o.optionId)),
]
export const categoriesErrors = (list: Category[]) => [
  ...list.flatMap((c, n) => [...badId(`categories[${n}].categoryId`, c.categoryId), ...twice(i => `categories[${n}].itemIds[${i}]`, c.itemIds)]),
  ...twice(n => `categories[${n}].categoryId`, list.map(c => c.categoryId)),
]

/* ── 공개할 때. 메뉴, 선택지, 사진이 서로 맞는지 ── */
interface Menu { categories: Category[]; groups: OptionGroup[]; items: Item[]; alternatives: Alternative[] }

/** 띄어쓰기만 다른 이름도 같은 이름으로 본다 */
const bareName = (name: string) => name.normalize('NFC').replace(/\s/g, '')
export const sameName = (a: string, b: string) => bareName(a) === bareName(b)

/** 이름이 비었거나 쉬운 이름이 같은 것. 쉬운 이름만 보고 고르는 손님은 둘을 가릴 수 없다 */
function nameProblems(list: { at: string; name: string; easyName: string }[]): FieldError[] {
  const seen = new Set<string>()
  return list.flatMap(({ at, name, easyName }) => {
    const out = (['name', 'easyName'] as const).filter(k => !{ name, easyName }[k].trim()).map(k => problem(`${at}.${k}`, 'INVALID_REQUEST', '이름이 비었어요'))
    if (easyName.trim() && seen.has(bareName(easyName))) out.push(problem(`${at}.easyName`, 'LABEL_CONFLICT', `‘${easyName}’ 이름이 겹쳐요`))
    seen.add(bareName(easyName))
    return out
  })
}
/** 보이는 조건이 돌고 돌아 저를 가리키는 묶음. 서로 기다리느라 손님에게 영영 안 보인다 */
function isLooped(groups: Map<string, OptionGroup>, start: string): boolean {
  const next = (id: string) => groups.get(id)?.visibleWhen?.map(w => w.groupId) ?? [], seen = new Set<string>(), todo = next(start)
  for (let id = todo.pop(); id !== undefined; id = todo.pop()) {
    if (id === start) return true
    if (seen.has(id)) continue
    seen.add(id)
    todo.push(...next(id))
  }
  return false
}
/** 미리 골라 둔 것이 그 메뉴에서 고를 수 있는 것인지 */
function choiceProblems(at: string, item: Item, groups: Map<string, OptionGroup>, options: Options | undefined): FieldError[] {
  return Object.entries(options ?? {}).flatMap(([groupId, ids]) => {
    const g = item.groupIds.includes(groupId) ? groups.get(groupId) : undefined
    if (!g) return [problem(`${at}.${groupId}`, 'NOT_FOUND', `‘${item.name}’에 없는 선택 묶음이에요 (${groupId})`)]
    return ids.filter(id => !g.options.some(o => o.optionId === id)).map(id => problem(`${at}.${groupId}`, 'NOT_FOUND', `‘${g.name}’에 없는 선택지예요 (${id})`))
  })
}

export function menuProblems(m: Menu, photos: { has(photoId: string): boolean }): FieldError[] {
  const items = byId(m.items, i => i.itemId), groups = byId(m.groups, g => g.groupId), out: FieldError[] = []
  const photo = (field: string, id: string | null | undefined) => { if (id != null && !photos.has(id)) out.push(problem(field, 'NOT_FOUND', '아직 쓸 수 없는 사진이에요')) }
  const when = (at: string, conditions: VisibleWhen | undefined) => conditions?.forEach((w, n) => {
    const g = groups.get(w.groupId)
    if (!g) return void out.push(problem(`${at}[${n}].groupId`, 'NOT_FOUND', `없는 선택 묶음이에요 (${w.groupId})`))
    for (const id of w.optionIds) if (!g.options.some(o => o.optionId === id)) out.push(problem(`${at}[${n}].optionIds`, 'NOT_FOUND', `‘${g.name}’에 없는 선택지예요 (${id})`))
  })

  for (const i of m.items) {
    const at = `items.${i.itemId}`
    for (const id of i.groupIds) if (!groups.has(id)) out.push(problem(`${at}.groupIds`, 'NOT_FOUND', `없는 선택 묶음이에요 (${id})`))
    out.push(...choiceProblems(`${at}.defaultOptions`, i, groups, i.defaultOptions))
    photo(`${at}.photoId`, i.photoId)
    i.photoWhen.forEach((p, n) => {
      when(`${at}.photoWhen[${n}].when`, p.when)
      p.layers.forEach((l, k) => {
        photo(`${at}.photoWhen[${n}].layers[${k}].photoId`, l.photoId)
        if (l.groupId !== undefined && !groups.has(l.groupId)) out.push(problem(`${at}.photoWhen[${n}].layers[${k}].groupId`, 'NOT_FOUND', `없는 선택 묶음이에요 (${l.groupId})`))
      })
    })
  }
  out.push(...nameProblems(m.items.filter(i => i.active).map(i => ({ at: `items.${i.itemId}`, ...i }))))

  for (const g of m.groups) {
    const at = `groups.${g.groupId}`
    if (g.defaultOptionId !== null && !g.options.some(o => o.optionId === g.defaultOptionId)) out.push(problem(`${at}.defaultOptionId`, 'NOT_FOUND', '기본 선택지가 지워졌어요. 다시 골라 주세요'))
    if (g.min > g.max) out.push(problem(`${at}.min`, 'INVALID_REQUEST', '최대보다 많이 고르게 할 수 없어요'))
    else if (g.min > g.options.length) out.push(problem(`${at}.min`, 'INVALID_REQUEST', '선택지보다 많이 고르게 할 수 없어요'))
    when(`${at}.visibleWhen`, g.visibleWhen)
    if (isLooped(groups, g.groupId)) out.push(problem(`${at}.visibleWhen`, 'INVALID_REQUEST', '보이는 조건이 서로 물려 있어 손님에게 보이지 않아요'))
    g.options.forEach((o, n) => {
      when(`${at}.options[${n}].visibleWhen`, o.visibleWhen)
      if (o.visibleWhen?.some(w => w.groupId === g.groupId)) out.push(problem(`${at}.options[${n}].visibleWhen`, 'INVALID_REQUEST', '같은 묶음을 조건으로 쓸 수 없어요'))
      photo(`${at}.options[${n}].photoId`, o.photoId)
    })
    /* 조건이 있는 선택지는 한 번에 같이 보이지 않을 수 있어 이름이 같아도 둔다 */
    out.push(...nameProblems(g.options.flatMap((o, n) => (o.visibleWhen ? [] : [{ at: `${at}.options[${n}]`, ...o }]))))
  }

  m.categories.forEach((c, n) => c.itemIds.forEach(id => { if (!items.has(id)) out.push(problem(`categories[${n}].itemIds`, 'NOT_FOUND', `없는 메뉴예요 (${id})`)) }))
  out.push(...nameProblems(m.categories.map((c, n) => ({ at: `categories[${n}]`, ...c }))))
  m.alternatives.forEach((a, n) => {
    const item = items.get(a.itemId)
    if (!item?.active) out.push(problem(`alternatives[${n}].itemId`, 'NOT_FOUND', '메뉴판에 없는 메뉴예요'))
    else out.push(...choiceProblems(`alternatives[${n}].options`, item, groups, a.options))
  })
  return out
}

/** 이 메뉴판이 쓰는 사진 번호 */
export const photosIn = (m: Pick<Menu, 'items' | 'groups'>): Set<string> => new Set([
  ...m.items.flatMap(i => [i.photoId, ...i.photoWhen.flatMap(p => p.layers.map(l => l.photoId))]), ...m.groups.flatMap(g => g.options.map(o => o.photoId)),
].filter(id => id != null))

/* ── 배치 ── */
/** 배치가 가리키는 메뉴와 선택지가 메뉴판에 있는지 */
export function layoutMenuProblems(layout: Layout, catalog: Pick<Catalog, 'items' | 'groups'>): FieldError[] {
  const items = byId(catalog.items.filter(i => i.active), i => i.itemId), groups = byId(catalog.groups, g => g.groupId)
  const shows = (at: string, itemId: string, options?: Options) => {
    const item = items.get(itemId)
    return item ? choiceProblems(`${at}.options`, item, groups, options) : [problem(`${at}.itemId`, 'NOT_FOUND', '메뉴판에 없는 메뉴예요')]
  }
  return [
    ...shows('poster', layout.poster.itemId, layout.poster.options),
    ...layout.blocks.flatMap((b, n) => {
      if (b.type === 'banner') return shows(`blocks[${n}]`, b.itemId, b.options)
      return b.type === 'pick' ? (b.itemIds ?? []).filter(id => !items.has(id)).map(id => problem(`blocks[${n}].itemIds`, 'NOT_FOUND', `메뉴판에 없는 메뉴예요 (${id})`)) : []
    }),
  ]
}

/** 흰 글자와의 대비(WCAG)가 4.5:1 이상인지 */
function isReadable(color: string): boolean {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 1.05 / (0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05) >= 4.5
}
/** 배치의 모든 규칙. 메뉴 자리를 없앤 것은 PROTECTED_AREA */
export function layoutProblems(layout: Layout, catalog: Pick<Catalog, 'items' | 'groups'>): FieldError[] {
  const colors = [['color', layout.color], ['poster.bg', layout.poster.bg], ...layout.blocks.flatMap((b, n) => (b.type === 'banner' ? [[`blocks[${n}].bg`, b.bg]] : []))] as [string, string][]
  const ids = layout.blocks.map(b => b.id)
  return [
    ...colors.filter(([, color]) => !isReadable(color)).map(([field]) => problem(field, 'LAYOUT_INVALID', '흰 글자가 잘 안 보이는 색이에요')),
    ...ids.flatMap((id, n) => (ids.indexOf(id) < n ? [problem(`blocks[${n}].id`, 'LAYOUT_INVALID', '같은 번호가 있어요')] : [])),
    ...(layout.blocks.filter(b => b.type === 'menu').length === 1 ? [] : [problem('blocks', 'PROTECTED_AREA', '메뉴 자리는 꼭 하나 있어야 해요')]),
    ...layoutMenuProblems(layout, catalog),
  ]
}
