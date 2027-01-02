// ‘말로 부르는 다른 이름’을 넣어도 되는지는 contracts/alias.mjs 하나가 정한다. 매장 편집기도 같은 파일을 쓴다
import { checkAlias, checkAliases, plain } from '../../contracts/alias.mjs'
import hints from '../../contracts/voice-hints.json'
import type { Item, OptionGroup } from '../generated/schema'
import type { FieldError } from './validate'

type Option = OptionGroup['options'][number]
type Target = { item: Item } | { groupId: string; option: Option }
interface Checked { aliases: string[]; problems: { index: number; code: string; message: string }[] }

/** 막는 까닭은 그 이름과 같은 묶음만 보고 정한다. 다른 메뉴와 겹치는 것은 막지 않고 화면이 알리므로 메뉴를 넘기지 않는다 */
function look(at: string, list: string[], target: Target, groups: OptionGroup[]): { aliases: string[]; errors: FieldError[] } {
  const { aliases, problems } = (checkAliases as unknown as (l: string[], t: Target, c: unknown, h: unknown) => Checked)(list, target, { items: [], groups }, hints)
  return { aliases, errors: problems.map(p => ({ field: `${at}[${p.index}]`, code: p.code, message: p.message })) }
}

/** 말로 부르는 이름끼리 견줄 때는 띄어쓰기와 기호를 모두 뺀다 */
export const soundsSame = (a: string, b: string): boolean => plain(a) === plain(b)

/** 다듬은 메뉴와, 넣을 수 없는 이름 */
export function cleanItem(item: Item): { value: Item; errors: FieldError[] } {
  const { aliases, errors } = look('aliases', item.aliases, { item }, [])
  return { value: { ...item, aliases }, errors }
}
/** 다듬은 선택 묶음과, 넣을 수 없는 이름 */
export function cleanGroup(group: OptionGroup): { value: OptionGroup; errors: FieldError[] } {
  const errors: FieldError[] = []
  const options = group.options.map((option, n) => {
    if (!option.aliases) return option
    const r = look(`options[${n}].aliases`, option.aliases, { groupId: group.groupId, option }, [group])
    errors.push(...r.errors)
    return { ...option, aliases: r.aliases }
  })
  return { value: { ...group, options }, errors }
}

type Named = { name: string; easyName: string; aliases: string[] }
type Draft = { item: Named & { itemId: string; groupIds: string[] } } | { groupId: string; option: Named & { optionId: string } }
/** AI 가 지은 이름 가운데 넣어도 되는 것만 고른다. 넣을 수는 있지만 다른 메뉴나 선택지와 헷갈리는 이름(notice)도 뺀다 */
export function usableAliases(words: string[], target: Draft, menu: { items: Item[]; groups: OptionGroup[] }): string[] {
  const one = checkAlias as unknown as (w: string, t: Draft, c: unknown, h: unknown) => { word: string; problem: unknown; notice: unknown }, own = 'item' in target ? target.item : target.option, out: string[] = []
  for (const w of words) {
    const list = { ...own, aliases: [...own.aliases, ...out] }, { word, problem, notice } = one(w, 'item' in target ? { item: { ...target.item, ...list } } : { ...target, option: { ...target.option, ...list } }, menu, hints)
    if (!problem && !notice) out.push(word)
  }
  return out
}
