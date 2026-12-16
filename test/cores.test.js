import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildCoreTree } from '../lib/cores.js'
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
  {
    kind: '意象', name: '雨',
    states: [1, 2, 3, 4].map((para) => ({ para, state: '雨' })),
  },
  {
    kind: '意象', name: '灯',
    states: [5, 6, 7, 8].map((para) => ({ para, state: '灯' })),
  },
]

const eventCard = {
  kind: '事件', name: '等到雨停',
  states: [
    { para: 1, state: '还在等' },
    { para: 7, state: '已经走了' },
  ],
}

test('短文 <10 段也能推出完整四级核心树（不许只推一半）', () => {
  const tree = buildCoreTree({
    bodyRows: body8,
    chapters: chapters2,
    groupDecl: [],
    cardRows: [...imageCards, eventCard],
    p1Rows: p1_8,
  })
  // 四级都在
  assert.ok(tree.groups.length >= 2, '段落群')
  assert.ok(tree.unitPlotCores.length >= 1, '单元剧情核心')
  assert.ok(tree.unitPlots.length >= 1, '单元剧情')
  assert.equal(tree.unitStoryCores.length, 1, '单元故事核心')
  assert.equal(tree.unitStories.length, 1, '单元故事')
  assert.ok(tree.wholeCore, '全文核心')
  assert.ok(tree.whole, '全文')
  // 四级核心都有变化过程的一句话
  for (const core of [...tree.unitPlotCores, ...tree.unitStoryCores, tree.wholeCore]) {
    assert.equal(typeof core.process?.text, 'string')
    assert.ok(core.process.text.length > 8, `process.text 太短：${core.id}`)
    assert.notEqual(core.process.text, core.id)
    assert.match(core.process.text, /从/)
  }
  // 完整性：章/群/核心/单元/故事/全文都定
  for (const [k, v] of Object.entries(tree.statuses)) assert.equal(v, '定', `${k} 应为定`)
  assert.equal(tree.status, '定')
})

test('章级标注缺失时不崩：按段落群推断，chapterStatus 标未测', () => {
  const body6 = body8.slice(0, 6)
  const p1 = p1_8.slice(0, 6)
  const tree = buildCoreTree({
    bodyRows: body6,
    chapters: [],
    groupDecl: [[1, 3], [4, 6]],
    cardRows: [],
    p1Rows: p1,
  })
  assert.equal(tree.chapterStatus, '未测')
  assert.equal(tree.chapterSource, '默认整篇')
  assert.equal(tree.chapters.length, 1)
  assert.equal(tree.chapters[0].from, 1)
  assert.equal(tree.chapters[0].to, 6)
  assert.equal(tree.groupStatus, '未测')
  assert.equal(tree.groupSource, '标注（非意象）')
  // 降级后核心树仍然能推（群级 token 有方向变化）
  assert.ok(tree.unitPlotCores.length >= 1)
  assert.equal(tree.unitStoryCores.length, 1, '单单元剧情要升格成单元故事核心，不能只推一半')
  assert.ok(tree.wholeCore)
  assert.ok(tree.failures.some((f) => f.subject === 'chapter'))
})

test('没有章、没有群、没有事件卡：不崩，默认整篇一群，核心未测', () => {
  const tree = buildCoreTree({
    bodyRows: body8.slice(0, 4),
    chapters: [],
    groupDecl: [],
    cardRows: [],
    p1Rows: [],
  })
  assert.equal(tree.chapterStatus, '未测')
  assert.equal(tree.groupStatus, '未测')
  assert.equal(tree.coreStatus, '未测')
  assert.equal(tree.unitPlotCores.length, 0)
  assert.equal(tree.unitStoryCores.length, 0)
  assert.equal(tree.wholeCore, null)
  assert.ok(tree.failures.length >= 1)
})

test('L1 只产核心树，不产曲线：输出里没有 curve/points/peaks/valleys', () => {
  const tree = buildCoreTree({
    bodyRows: body8,
    chapters: chapters2,
    groupDecl: [],
    cardRows: [...imageCards, eventCard],
    p1Rows: p1_8,
  })
  const s = JSON.stringify(tree)
  assert.doesNotMatch(s, /"curve"/)
  assert.doesNotMatch(s, /"points"/)
  assert.doesNotMatch(s, /"peaks"/)
  assert.doesNotMatch(s, /"valleys"/)
})

test('parseAnnotation 独立读 chapters：和 groups 并存也不丢', () => {
  const ann = parseAnnotation(JSON.stringify({
    chapters: chapters2,
    groups: [[1, 4], [5, 8]],
  }), body8)
  assert.equal(ann.problems.length, 0)
  assert.equal(ann.chapters.length, 2)
  assert.equal(ann.chapters[0].from, 1)
  assert.equal(ann.chapters[1].to, 8)
  assert.deepEqual(ann.groups, [[1, 4], [5, 8]])
})

test('scorePiece 的 l1 与 JSON 都带核心树（接线）', () => {
  const r = scorePiece({
    title: 't',
    bodyRows: body8,
    chapters: chapters2,
    cardRows: [...imageCards, eventCard],
    p1Rows: p1_8,
  })
  assert.ok(r.l1?.wholeCore, 'scorePiece 返回 l1')
  assert.ok(r.json?.l1?.wholeCore, '结构化 JSON 带 l1')
  assert.equal(r.l1.unitStoryCores.length, 1)
})

