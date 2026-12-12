import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildCoreTree } from '../lib/cores.js'
import { buildL2 } from '../lib/l2.js'
import { runChecks } from '../lib/checks.js'
import { scorePiece } from '../lib/score.js'

const body8 = [
  '第一段，雨落在门外。',
  '第二段，他还在等。',
  '第三段，灯亮着。',
  '第四段，他起身。',
  '第五段，灯灭了。',
  '第六段，他推门。',
  '第七段，雨停了。',
  '第八段，他走了。',
].map((text, i) => ({ para: i + 1, text }))

const p1_8 = [
  { para: 1, direction: 1, strength: 1, function: '交代' },
  { para: 2, direction: 1, strength: 1, function: '铺垫' },
  { para: 3, direction: 1, strength: 2, function: '蓄势' },
  { para: 4, direction: 1, strength: 1, function: '转折' },
  { para: 5, direction: -1, strength: 2, function: '释放' },
  { para: 6, direction: -1, strength: 1, function: '回收' },
  { para: 7, direction: 1, strength: 1, function: '转折' },
  { para: 8, direction: 1, strength: 1, function: '留白' },
]

const chapters2 = [
  { from: 1, to: 4, summary: '等', startsUnit: true },
  { from: 5, to: 8, summary: '走', endsUnit: true },
]

const cardRows = [
  { kind: '意象', name: '雨', states: [1, 2, 3, 4].map((para) => ({ para, state: '雨' })) },
  { kind: '意象', name: '灯', states: [5, 6, 7, 8].map((para) => ({ para, state: '灯' })) },
  { kind: '事件', name: '等到雨停', states: [{ para: 1, state: '还在等' }, { para: 7, state: '已经走了' }] },
]

const fixture = () => {
  const l1 = buildCoreTree({ bodyRows: body8, chapters: chapters2, groupDecl: [], cardRows, p1Rows: p1_8 })
  const l2 = buildL2({ coreTree: l1 })
  return { l1, l2 }
}

const deepFreeze = (o) => {
  if (!o || typeof o !== 'object' || Object.isFrozen(o)) return o
  Object.freeze(o)
  for (const v of Object.values(o)) deepFreeze(v)
  return o
}

test('顺序固定 L8→L7→L6→L5；四层都能出 check', () => {
  const { l1, l2 } = fixture()
  const r = runChecks({ coreTree: l1, l2 })
  assert.deepEqual(r.order, ['L8', 'L7', 'L6', 'L5'])
  assert.deepEqual(r.executed, ['L8', 'L7', 'L6', 'L5'])
  for (const layer of ['L8', 'L7', 'L6', 'L5']) assert.equal(r.statuses[layer], '定', `${layer} 应能核`)
  assert.ok(r.checks.length >= 4)
  for (const c of r.checks) {
    assert.ok(c.id && c.layer && c.subject && c.upper && c.lower)
    assert.ok(['一致', '矛盾', '未核'].includes(c.verdict))
    assert.ok(c.confidence && ['高', '中', '低'].includes(c.confidence.level))
  }
})

test('矛盾只报不改：跑完 P5~P8 后 L1/L2 逐字节一致（冻结对象也通过）', () => {
  const { l1, l2 } = fixture()
  // 在测试准备阶段塞一个不属于该核心群的节点，制造一处矛盾。
  // 之后 runChecks 收到的就是同一个 l1 / l2 引用，不是跑完后的副本。
  l2.nodes.push({
    id: 'n-bad', coreId: l1.unitPlotCores[0].id, unitPlotId: l1.unitPlots[0].id,
    groupId: 'g-out', para: 99, kind: '峰', v: 1, delta: 1, weight: 1,
    anchor: { para: 99, group: 'g-out', unitPlot: l1.unitPlots[0].id, core: l1.unitPlotCores[0].id },
  })
  deepFreeze(l1)
  deepFreeze(l2)
  const before = JSON.stringify({ l1, l2 })
  const r = runChecks({ coreTree: l1, l2 })
  const after = JSON.stringify({ l1, l2 })
  assert.equal(after, before, '核验前后 L1/L2 必须逐字节一致')
  assert.equal(Object.isFrozen(l1), true)
  assert.equal(Object.isFrozen(l2), true)
  // 汇总状态在 checks.rollup，不在 coreTree 上
  assert.equal(r.rollup.coreStatus, l1.coreStatus)
  assert.equal(r.rollup.unitPlotStatus, l1.unitPlotStatus)
  assert.equal(r.rollup.unitStoryStatus, l1.unitStoryStatus)
  assert.equal(r.rollup.wholeStatus, l1.wholeStatus)
  assert.equal(r.rollup.groupSource, l1.groupSource)
  assert.deepEqual(r.rollup.layers, r.statuses)
  const hit = r.checks.find((c) => c.id === 'chk-L5-n-bad')
  assert.equal(hit?.verdict, '矛盾')
  assert.ok(hit.diff && hit.diff.why)
  assert.ok(r.failures.some((f) => f.kind === 'contradiction' && f.subject === 'n-bad'))
})

test('链式阻断：L8 未测 → L7/L6/L5 全停，blockedBy 指上层', () => {
  const { l1, l2 } = fixture()
  const r = runChecks({ coreTree: l1, l2, overrides: { L8: '未测' } })
  assert.equal(r.statuses.L8, '未测')
  assert.equal(r.checks.filter((c) => c.layer === 'L8').length, 0, 'L8 未测不许出结论')
  assert.equal(r.statuses.L7, '未测')
  assert.equal(r.gates.L7.blockedBy, 'L8')
  assert.equal(r.statuses.L6, '未测')
  assert.equal(r.gates.L6.blockedBy, 'L7')
  assert.equal(r.statuses.L5, '未测')
  assert.equal(r.gates.L5.blockedBy, 'L6')
  assert.equal(r.executed.includes('L7'), false)
  assert.equal(r.executed.includes('L6'), false)
  assert.equal(r.executed.includes('L5'), false)
  for (const layer of ['L7', 'L6', 'L5']) {
    assert.equal(r.checks.filter((c) => c.layer === layer).length, 0, `${layer} 停住后不许出 check`)
    assert.ok(r.failures.some((f) => f.layer === layer && f.kind === 'gate'), `${layer} 要有 gate 失败记录`)
  }
})

test('上游结构未定：L8 直接未测 + blockedBy=L1，链继续停', () => {
  const l1 = buildCoreTree({ bodyRows: body8.slice(0, 4), chapters: [], groupDecl: [], cardRows: [], p1Rows: [] })
  const l2 = buildL2({ coreTree: l1 })
  const r = runChecks({ coreTree: l1, l2 })
  assert.equal(r.statuses.L8, '未测')
  assert.equal(r.gates.L8.blockedBy, 'L1')
  assert.equal(r.statuses.L7, '未测')
  assert.equal(r.gates.L7.blockedBy, 'L8')
  assert.equal(r.statuses.L6, '未测')
  assert.equal(r.gates.L6.blockedBy, 'L7')
  assert.equal(r.statuses.L5, '未测')
  assert.equal(r.gates.L5.blockedBy, 'L6')
})

test('scorePiece 的 checks/failures 接线：JSON 能看到核验结果', () => {
  const r = scorePiece({ title: 't', bodyRows: body8, chapters: chapters2, cardRows, p1Rows: p1_8 })
  assert.ok(r.checks?.checks?.length >= 4)
  assert.ok(r.json?.checks?.length >= 4)
  assert.ok(Array.isArray(r.failures))
  assert.ok(r.pipeline?.checks?.statuses?.L8)
})
