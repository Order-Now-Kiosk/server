// 빌드한 웹을 개발 서버 설정으로 띄운다. 공유 서버와 데이터베이스에는 접근하지 않는다.
import assert from 'node:assert/strict'
import { unstable_dev } from 'wrangler'

const worker = await unstable_dev('src/index.ts', {
  env: 'dev', local: true, port: 0, experimental: { disableExperimentalWarning: true },
})
try {
  const get = async (path, status, type) => {
    const response = await fetch(new URL(path, 'http://127.0.0.1:' + worker.port), { redirect: 'manual' })
    assert.equal(response.status, status, path)
    if (type) assert.match(response.headers.get('content-type') ?? '', type, path)
    return response
  }
  const redirect = await get('/manager?store=coffee', 308)
  assert.equal(redirect.headers.get('location'), '/manager/?store=coffee')
  const html = await (await get('/manager/', 200, /text\/html/)).text()
  assert.equal(await (await get('/manager/menu', 200, /text\/html/)).text(), html)
  for (const [extension, type] of [['js', /javascript/], ['css', /text\/css/], ['svg', /image\/svg/]]) {
    const path = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].find(([, url]) => url.endsWith('.' + extension))?.[1]
    assert.ok(path?.startsWith('/manager/'), extension)
    await get(path, 200, type)
  }
  await get('/manager/assets/ordernow.svg', 200, /image\/svg/)
  await get('/manager/assets/missing.js', 404)
  await get('/manager/.env', 404)
  await get('/docs', 200, /text\/html/)
  await get('/v1/missing', 404, /application\/json/)
  await get('/', 200, /text\/plain/)
  console.log('매장 관리 화면과 서버 경로 확인 완료')
} finally {
  await worker.stop()
}
