import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  DEPTHS, DEPTH_COEFFICIENTS, estimateDepth, estimateStats, requiredTokens, structureTokens,
} from '../lib/depth.js'
import { scorePiece } from '../lib/score.js'

const stats = (over = {}) => ({
  chars: 1000,
  paras: 20,
  cards: 0,
  lines: 0,
  groups: 5,
  unitPlots: 2,
  unitStories: 1,
  nodes: 2,
  ...over,
})

test('分档只有三档；读进来和写出去是两笔不同的成本', () => {
  assert.deepEqual(DEPTHS, ['light', 'standard', 'full'])
  assert.equal(DEPTH_COEFFICIENTS.paraIn, 6)
  assert.equal(DEPTH_COEFFICIENTS.paraOut, 12)
  assert.notEqual(DEPTH_COEFFICIENTS.paraIn, DEPTH_COEFFICIENTS.paraOut)
  const s = { ...stats({ cards: 0, lines: 0 }), tokenEstimate: 0 }
  const light = requiredTokens('light', s)
  assert.equal(light, 20 * 6 + 20 * 12, 'paras*6 与 paras*12 都要算，不能合并')
  assert.equal(structureTokens('light', s), 0)
})

test('缺 capacity 证据：capacity 未测，不能报 true，先 standard，进失败清单', () => {
  const r = estimateDepth({ stats: stats() })
  assert.equal(r.capacity.status, '未测')
  assert.equal(r.canReadInOnePass, null)
  assert.equal(r.depth, 'standard')
  assert.ok(r.failures.some((f) => f.kind === 'capacity'))
})

test('正文+标注超过预算：一次吃不下 → full', () => {
  const r = estimateDepth({
    capacity: { maxTokens: 1000, tokenEstimate: 2000 },
    stats: stats({ chars: 2000, paras: 10 }),
  })
  assert.equal(r.capacity.status, '定')
  assert.equal(r.canReadInOnePass, false)
  assert.equal(r.depth, 'full')
  assert.deepEqual(r.skipped, [])
})

test('full 放不下、standard 放得下：选 standard，P5~P8 标未跑', () => {
  const r = estimateDepth({
    capacity: { maxTokens: 3500, tokenEstimate: 1000 },
    stats: stats({ chars: 1000, paras: 20, cards: 2, lines: 2 }),
  })
  assert.equal(r.capacity.fits.full, false)
  assert.equal(r.capacity.fits.standard, true)
  assert.equal(r.depth, 'standard')
  assert.equal(r.recommendation, 'standard')
  assert.deepEqual(r.skipped, ['L5', 'L6', 'L7', 'L8'])
})

test('显式 light：按 light 跑，L1~L9 未跑', () => {
  const r = estimateDepth({
    depth: 'light',
    capacity: { maxTokens: 100000, tokenEstimate: 100 },
    stats: stats({ paras: 10, chars: 500 }),
  })
  assert.equal(r.depth, 'light')
  assert.deepEqual(r.skipped, ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9'])
})

test('显式 full 超预算：降到能放下的最深档，并记 capacity-clamped', () => {
  const r = estimateDepth({
    depth: 'full',
    capacity: { maxTokens: 3500, tokenEstimate: 1000 },
    stats: stats({ chars: 1000, paras: 20, cards: 2, lines: 2 }),
  })
  assert.equal(r.depth, 'standard')
  assert.ok(r.failures.some((f) => f.kind === 'capacity-clamped'))
})

test('收益高且 full 放得下：auto 选 full', () => {
  const r = estimateDepth({
    goal: 'structure',
    capacity: { maxTokens: 100000, tokenEstimate: 1000 },
    stats: stats({ cards: 6, lines: 3, unitStories: 2 }),
  })
  assert.equal(r.costBenefit.benefit, '高')
  assert.equal(r.depth, 'full')
})

test('DSH 自报 true 但核算 false：capacity-mismatch，按核算为准', () => {
  const r = estimateDepth({
    capacity: { maxTokens: 1000, tokenEstimate: 2000, canReadInOnePass: true },
    stats: stats({ chars: 2000, paras: 10 }),
  })
  assert.equal(r.canReadInOnePass, false)
  assert.ok(r.failures.some((f) => f.kind === 'capacity-mismatch'))
})

test('estimateStats 缺结构统计时给默认估算，并标 estimated', () => {
  const s = estimateStats({ chars: 800, paras: 40 })
  assert.ok(s.groups >= 1)
  assert.ok(s.unitPlots >= 1)
  assert.ok(s.estimated.includes('groups'))
  assert.ok(s.estimated.includes('unitPlots'))
})

test('scorePiece 的结构化 JSON 带 depth；没给 capacity → capacity 未测、默认 standard', () => {
  const bodyRows = [
    { para: 1, text: '第一段，交代。' },
    { para: 2, text: '第二段，铺垫。' },
    { para: 3, text: '第三段，转折。' },
    { para: 4, text: '第四段，收束。' },
  ]
  const p1Rows = [
    { para: 1, direction: 1, strength: 1, function: '交代' },
    { para: 2, direction: 1, strength: 1, function: '铺垫' },
    { para: 3, direction: -1, strength: 2, function: '转折' },
    { para: 4, direction: 1, strength: 1, function: '收束' },
  ]
  const r = scorePiece({ title: 't', bodyRows, p1Rows })
  assert.equal(r.depth.capacity.status, '未测')
  assert.equal(r.depth.depth, 'standard')
  assert.equal(r.json.depth.depth, 'standard')
})

