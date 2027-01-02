// ‘말로 부르는 다른 이름’을 넣어도 되는지는 contracts/alias.mjs 하나가 정한다. 매장 편집기도 같은 파일을 쓴다
import { checkAliases } from '../../contracts/alias.mjs'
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
