/**
 * 0.5.16 交流目录：结构、过滤、工具注册。
 * 不测“问得好不好”，只测目录能被 DSH 正确消费。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { CATALOG, getCatalog, validateCatalog } from '../lib/interaction.js'

test('interaction.json 结构合法；ID 唯一；mapsTo/owner/priority 都在', () => {
  assert.deepEqual(validateCatalog(CATALOG), [])
})

test('title 默认只返回未问过的 core/optional 问题；core 没答完 done=false', () => {
  const c = getCatalog({ section: 'title', mode: 'read', answers: { title: '苟成神君' } })
  assert.equal(c.section, 'title')
  assert.ok(c.questions.some((q) => q.id === 'title'))
  assert.ok(c.questions.some((q) => q.id === 'genre'))
  assert.equal(c.questions.find((q) => q.id === 'genre').ask.includes('这篇文章'), false)
  assert.equal(c.done, false)
  assert.ok(c.dshTasks.length >= 3)
  assert.ok(c.flow.length > 0)
})

test('asked 过滤；有标题才问简介；after 只返回反馈问题', () => {
  const noTitle = getCatalog({ section: 'title', asked: ['title'] })
  assert.equal(noTitle.questions.some((q) => q.id === 'title'), false)
  assert.equal(noTitle.questions.some((q) => q.id === 'synopsis'), false)

  const withTitle = getCatalog({ section: 'title', answers: { title: '苟成神君' } })
  assert.equal(withTitle.questions.some((q) => q.id === 'synopsis'), true)

  const after = getCatalog({ section: 'title', phase: 'after' })
  assert.equal(after.questions.length, 2)
  assert.ok(after.questions.every((q) => q.phase === 'after'))
  assert.equal(after.dshTasks.length, 0)
})

test('问句里不出现英文键名；mapsTo 都能落到 answers/titleSignals/bodySignals 等路径', () => {
  for (const q of CATALOG.sections.title.questions) {
    assert.doesNotMatch(q.ask, /genre|audience|authorStage|titleSignals|answers\./i, q.id)
    assert.ok(q.mapsTo)
  }
  for (const t of CATALOG.sections.title.dshTasks) {
    assert.doesNotMatch(t.instruction, /genre|audience|authorStage/i, t.id)
    assert.ok(t.mapsTo)
  }
})

test('lt_ask 注册并能返回目录文本 + JSON', async () => {
  const mod = await import('../index.js')
  const tools = new Map()
  mod.apply({ tools: { register: (t) => tools.set(t.name, t) } })
  const out = await tools.get('lt_ask').execute({ section: 'title', mode: 'read' })
  assert.match(out.text, /要问用户的/)
  assert.match(out.text, /流程（照做，别漏）/)
  assert.match(out.text, /机器可读目录/)
  assert.match(out.text, /"mapsTo"/)
  const json = JSON.parse(out.json)
  assert.equal(json.section, 'title')
  assert.ok(json.questions.length >= 2)
})
