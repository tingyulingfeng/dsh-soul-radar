/**
 * 2.核心阅读体验：DSH signals → 五行读数（偏离/收束/定位/同层/上层）。
 * 不测具体文例；测判据形状、未测、和 lt_score 的接入。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCoreExperience } from '../lib/core-experience.js'
import { scorePiece } from '../lib/score.js'

const eraserLines = [
  { id: 'act-a', name: '主角动作', derivedFrom: [] },
  { id: 'act-b', name: '同桌动作', derivedFrom: [] },
  { id: 'psy-a', name: '主角心理', derivedFrom: ['act-a'], clues: ['她伸手又缩回'] },
  { id: 'psy-b', name: '同桌心理', derivedFrom: ['act-b'], clues: ['碰到橡皮缩手'] },
  { id: 'rel', name: '关系进展', derivedFrom: ['psy-a', 'psy-b'], clues: ['接过橡皮、埋头擦、递回又缩手'] },
]

const good = {
  unit: '单元剧情',
  id: 'eraser',
  core: {
    from: '陌生',
    to: '关系进展',
    how: '主角和同桌围绕橡皮的试探、退缩、接受、害羞',
  },
  deviation: { level: '低', why: '所有部分都围绕关系进展' },
  lines: eraserLines,
  sameLevel: { type: 'logic-axis', level: '低', why: '顺序和关联都清楚' },
  upper: { level: '低', contribution: '阶梯', why: '为单元故事的认知变化铺垫' },
}

const bodyRows = [
  { para: 1, text: '她伸手又缩回去。' },
  { para: 2, text: '我把半块橡皮推过去。' },
  { para: 3, text: '她愣了一下，接过去擦起来。' },
]

test('完整信号：五行齐全，核心定位/收束/偏离/同层/上层都出档', () => {
  const r = buildCoreExperience({ coreSignals: good })
  assert.equal(r.units.length, 1)
  const u = r.units[0]
  assert.equal(u.unit, '单元剧情')
  assert.deepEqual(u.rows.map((x) => x.id), ['deviation', 'overload', 'positioning', 'sameLevel', 'upper'])
  assert.equal(u.rows.find((x) => x.id === 'deviation').level, '低')
  assert.equal(u.rows.find((x) => x.id === 'overload').level, '低')
  assert.equal(u.rows.find((x) => x.id === 'positioning').level, '低')
  assert.equal(u.rows.find((x) => x.id === 'sameLevel').level, '低')
  assert.equal(u.rows.find((x) => x.id === 'upper').level, '低')
  assert.deepEqual(u.missing, [])
  assert.match(r.action.direction, /唯一核心/)
})

test('静态核心=中心锚定物；真双核/同层指向矛盾/上层未服务都能报高', () => {
  const battle = [
    { id: 'battle', name: '战斗', derivedFrom: [] },
    { id: 'break', name: '突破瓶颈', derivedFrom: [] },
    { id: 'effort', name: '全靠努力', derivedFrom: ['battle'], clues: ['战斗里自己撑下来'] },
    { id: 'master', name: '师傅指点', derivedFrom: ['break'], clues: ['突破瓶颈靠师傅点醒'] },
  ]
  const r = buildCoreExperience({
    coreSignals: {
      unit: '单元故事',
      core: { anchor: '角色' },
      deviation: { level: '中', why: '部分段落偏题' },
      lines: battle,
      sameLevel: { type: 'direction-conflict', level: '高', why: '目标冲突且没有解释' },
      upper: { level: '中', contribution: '对比', why: '只做了一点对照' },
    },
  })
  const u = r.units[0]
  const pos = u.rows.find((x) => x.id === 'positioning')
  assert.equal(pos.level, '高')
  assert.match(pos.why, /中心锚定物/)
  const over = u.rows.find((x) => x.id === 'overload')
  assert.equal(over.level, '高')
  assert.equal(over.kind, 'true-dual')
  const same = u.rows.find((x) => x.id === 'sameLevel')
  assert.equal(same.level, '高')
  assert.deepEqual(same.typeLabels, ['指向矛盾'])
  assert.equal(u.rows.find((x) => x.id === 'upper').level, '中')
})

test('缺信号：五行都未测，missing/followUp 列出来', () => {
  const r = buildCoreExperience({ coreSignals: { unit: '全文' } })
  const u = r.units[0]
  assert.equal(u.rows.length, 5)
  assert.ok(u.rows.every((x) => x.level === '未测'))
  assert.ok(u.missing.includes('deviation'))
  assert.ok(u.missing.includes('overload'))
  assert.ok(u.missing.includes('positioning'))
  assert.equal(u.followUp.length, 5)
})

test('只有结果没有过程 how：定位报问题；同层数组聚合并标类型', () => {
  const r = buildCoreExperience({
    coreSignals: [{
      unit: '单元剧情',
      core: { from: '普通人', to: '超能力者' },
      deviation: '低',
      overload: { level: '低', kind: 'single' },
      sameLevel: [
        { type: 'time-axis', level: '中', why: '时间戳前后没补' },
        { type: 'logic-axis', level: '低', why: '逻辑轴尚可' },
      ],
      upper: { level: '低', contribution: '延迟', why: '伏笔' },
    }],
  })
  const u = r.units[0]
  assert.equal(u.rows.find((x) => x.id === 'positioning').level, '高')
  assert.match(u.rows.find((x) => x.id === 'positioning').why, /没有.*过程/)
  const same = u.rows.find((x) => x.id === 'sameLevel')
  assert.equal(same.level, '中')
  assert.deepEqual(same.typeLabels.sort(), ['时间轴混乱', '逻辑轴混乱'].sort())
})

test('lt_score 接入：报告有核心块、JSON 有 core、总分不变', () => {
  const withCore = scorePiece({ bodyRows, coreSignals: good, depth: 'light' })
  const withoutCore = scorePiece({ bodyRows, depth: 'light' })
  assert.match(withCore.report, /## 阅读体验·核心·单元剧情（分档，不是分数）/)
  assert.ok(withCore.json.readerExperience?.core?.units?.[0]?.rows?.length === 5)
  assert.equal(withCore.total, withoutCore.total)
})

test('lt_score 工具接收 coreSignals JSON', async () => {
  const idx = await import('../index.js')
  const tools = new Map()
  idx.apply({ tools: { register: (t) => tools.set(t.name, t) } })
  const out = await tools.get('lt_score').execute({
    body: '她伸手又缩回去。\n\n我把半块橡皮推过去。\n\n她愣了一下，接过去擦起来。',
    coreSignals: JSON.stringify(good),
    depth: 'light',
  })
  assert.match(out.text, /阅读体验·核心·单元剧情/)
  const json = JSON.parse(out.json)
  assert.equal(json.readerExperience.core.units[0].rows.length, 5)
})
