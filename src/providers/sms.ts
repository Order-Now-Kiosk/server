// 문자 보내기. 어느 문자 회사를 쓸지 아직 정하지 않았다
import { isOn, type Env } from '../env'
import { fail } from '../lib/errors'

/** 체험용 서버에서는 문자를 보내지 않는다. 번호는 늘 이것이다 */
export const DEMO_CODE = '123456'

/** 여섯 자리. 어느 번호든 나올 가능성이 같다 */
export function newCode(env: Env): string {
  if (isOn(env.DEMO)) return DEMO_CODE
  const limit = 4_294_000_000, [n] = crypto.getRandomValues(new Uint32Array(1)) as unknown as [number]
  return n < limit ? String(n % 1_000_000).padStart(6, '0') : newCode(env)
}

export async function sendCode(env: Env, _phone: string, _code: string): Promise<void> {
  if (isOn(env.DEMO)) return
  /* 문자 회사를 정하면 여기서 부른다. 그전까지 운영 서버는 로그인을 받지 않는다 */
  fail('PROVIDER_ERROR')
}
