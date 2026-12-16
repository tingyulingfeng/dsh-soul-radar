import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildCoreTree } from '../lib/cores.js'
import { buildL2 } from '../lib/l2.js'
import { parseAnnotation } from '../lib/annotation.js'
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

const imageCards = [
  { kind: '意象', name: '雨', states: [1, 2, 3, 4].map((para) => ({ para, state: '雨' })) },
  { kind: '意象', name: '灯', states: [5, 6, 7, 8].map((para) => ({ para, state: '灯' })) },
]

const eventCard = {
  kind: '事件', name: '等到雨停',
  states: [{ para: 1, state: '还在等' }, { para: 7, state: '已经走了' }],
}

const l1Fixture = () => buildCoreTree({
  bodyRows: body8,
  chapters: chapters2,
  groupDecl: [],
  cardRows: [...imageCards, eventCard],
  p1Rows: p1_8,
})

test('曲线只在 L2 出，且写明来自 L1 核心过程，不重扫段落', () => {
  const l1 = l1Fixture()
  const l2 = buildL2({ coreTree: l1 })
  assert.ok(l2.fluctuationLines.length >= 1)
  for (const line of l2.fluctuationLines) {
    assert.ok(line.coreId, '曲线必须归属核心')
    assert.match(line.source, /核心过程/)
    assert.ok(line.derivedFrom.some((x) => x.includes('process')), 'derivedFrom 要写核心过程')
    assert.ok(line.anchors && 'before' in line.anchors && 'after' in line.anchors)
    assert.ok(line.points.length >= 2)
    assert.ok(line.pointsDense.length >= line.points.length, '群点要能插成段级点')
    assert.ok(line.pointsDense.some((p) => p.interpolated), '中间段应是插值出来的')
  }
  assert.equal(l2.extract.curve.status, '定')
  assert.match(l2.extract.curve.source, /核心过程/)
  // 不接收/不输出原始段落扫描
  assert.equal('bodyRows' in l2, false)
  assert.equal('p1Rows' in l2, false)
})

test('节点归属到具体核心/单元剧情，不是只报段号', () => {
  const l1 = l1Fixture()
  const l2 = buildL2({ coreTree: l1 })
  assert.ok(l2.nodes.length >= 1)
  const coreIds = new Set(l1.unitPlotCores.map((c) => c.id))
  const unitIds = new Set(l1.unitPlots.map((u) => u.id))
  for (const n of l2.nodes) {
    assert.ok(coreIds.has(n.coreId), `节点 ${n.id} 的 coreId 不在 L1 核心树`)
    assert.ok(unitIds.has(n.unitPlotId), `节点 ${n.id} 的 unitPlotId 不在 L1 单元剧情`)
    assert.equal(n.belongsTo?.coreId, n.coreId)
    assert.equal(n.belongsTo?.unitPlotId, n.unitPlotId)
    assert.match(n.belongsTo?.label ?? '', /单元剧情.*核心/)
    assert.equal(n.anchor?.core, n.coreId)
    assert.equal(n.anchor?.unitPlot, n.unitPlotId)
  }
  const nodeIds = new Set(l2.nodes.map((n) => n.id))
  for (const r of l2.nodeRadiations) {
    assert.ok(nodeIds.has(r.nodeId), '辐射必须挂在存在的节点上')
    assert.ok(r.coreId && r.unitPlotId)
    assert.ok(r.groups.length >= 1)
  }
})

test('没有 L1 核心树：L2 不重扫原文，直接未测', () => {
  const l1 = buildCoreTree({ bodyRows: body8.slice(0, 4), chapters: [], groupDecl: [], cardRows: [], p1Rows: [] })
  assert.equal(l1.unitPlotCores.length, 0)
  const l2 = buildL2({ coreTree: l1 })
  assert.equal(l2.fluctuationLines.length, 0)
  assert.equal(l2.nodes.length, 0)
  assert.equal(l2.statuses.curveStatus, '未测')
  assert.equal(l2.extract.curve.status, '未测')
  assert.ok(l2.failures.length >= 1)
})

test('chapters 与 groups 并存：两边值都在，互不覆盖（防回归）', () => {
  const groups = [[1, 4], [5, 8]]
  const ann = parseAnnotation(JSON.stringify({ chapters: chapters2, groups }), body8)
  assert.equal(ann.problems.length, 0)
  assert.equal(ann.chapters.length, 2)
  assert.deepEqual(ann.chapters.map((c) => [c.from, c.to]), [[1, 4], [5, 8]])
  assert.deepEqual(ann.groups, groups)
  // 章和群都进核心树：章做脚手架，群做兜底，互不覆盖
  const l1 = buildCoreTree({ bodyRows: body8, chapters: chapters2, groupDecl: groups, cardRows: [], p1Rows: p1_8 })
  assert.equal(l1.chapters.length, 2)
  assert.deepEqual(l1.chapters.map((c) => [c.from, c.to]), [[1, 4], [5, 8]])
  assert.equal(l1.groupSource, '标注（非意象）')
  assert.deepEqual(l1.groups.map((g) => [g.from, g.to]), groups)
  assert.equal(l1.chapterStatus, '定')
})

test('scorePiece 的 l2 与 JSON 都带曲线/节点（接线）', () => {
  const r = scorePiece({
    title: 't',
    bodyRows: body8,
    chapters: chapters2,
    cardRows: [...imageCards, eventCard],
    p1Rows: p1_8,
  })
  assert.ok(r.l2?.fluctuationLines?.length >= 1)
  assert.ok(r.l2?.nodes?.length >= 1)
  assert.ok(r.json?.l2?.fluctuationLines?.length >= 1)
  assert.ok(r.pipeline?.l2?.nodes?.length >= 1)
})

