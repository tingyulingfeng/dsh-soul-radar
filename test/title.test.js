/**
 * 0.5.16 标题节：五行分档、标题侧/文章侧、缺数据未测、只出读数不进分。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildReaderExperience } from '../lib/title.js'
import { scorePiece } from '../lib/score.js'

const answers = { genre: '修仙爽文', audience: '男频爽文读者' }
const titleSignals = {
  type: '乱七八糟缝合式',
  tags: ['苟', '宗门', '入赘'],
  promise: { type: '修仙爽文', quality: '高', atmosphere: '中' },
}
const body = { type: '修仙爽文', qualityLevel: '中', atmosphereLevel: '中' }

test('五行齐全；缝合式标题侧高档；承诺密度文章侧按焦点给', () => {
  const re = buildReaderExperience({
    title: '苟成神君，宗门让我入赘吧',
    answers,
    titleSignals,
    bodySignals: { focus: { level: '低', why: '主次不分' } },
    body,
  })
  assert.equal(re.title.rows.length, 5)
  const ids = re.title.rows.map((r) => r.id)
  assert.deepEqual(ids, ['attract', 'type', 'quality', 'atmosphere', 'promiseDensity'])
  const attract = re.title.rows.find((r) => r.id === 'attract')
  assert.equal(attract.titleSide.level, '高')
  assert.equal(attract.titleSide.direction, '-')
  const density = re.title.rows.find((r) => r.id === 'promiseDensity')
  assert.equal(density.titleSide.level, '高')
  assert.equal(density.articleSide.level, '高')
  assert.equal(density.articleSide.direction, '-')
  assert.deepEqual(re.missing, [])
  assert.ok(re.action.direction.includes('高档负向'))
  assert.ok(re.action.boundary.some((x) => x.includes('不改分')))
})

test('类型/质量/氛围错位时，标题侧为负；文章侧不被强行判错', () => {
  const re = buildReaderExperience({
    title: '向光而行',
    answers: { genre: '都市官场爽文' },
    titleSignals: {
      type: '不知所谓抒情式',
      tags: [],
      promise: { type: '文艺', quality: '高', atmosphere: '高' },
    },
    body: { type: '都市官场爽文', qualityLevel: '低', atmosphereLevel: '低' },
  })
  const type = re.title.rows.find((r) => r.id === 'type')
  assert.equal(type.titleSide.level, '高')
  assert.equal(type.titleSide.direction, '-')
  assert.equal(type.articleSide.level === '未测', false)
  const quality = re.title.rows.find((r) => r.id === 'quality')
  assert.equal(quality.titleSide.direction, '-')
  assert.equal(quality.articleSide.level, '高')
  assert.equal(quality.articleSide.direction, '-')
})

test('缺 title 时 title=null，missing 带 title', () => {
  const re = buildReaderExperience({})
  assert.equal(re.title, null)
  assert.ok(re.missing.includes('title'))
})

test('有简介但没简介信号：简介表仍出五行，全部未测；missing 带 synopsisSignals', () => {
  const re = buildReaderExperience({
    title: '雨夜',
    synopsis: '一个雨夜的故事。',
    answers: { genre: '短篇' },
    titleSignals: { type: '其他', tags: [], promise: {} },
    body: { type: '短篇', qualityLevel: '中', atmosphereLevel: '中' },
  })
  assert.equal(re.synopsis.rows.length, 5)
  assert.ok(re.synopsis.rows.every((r) => r.titleSide.level === '未测'))
  assert.ok(re.missing.includes('synopsisSignals'))
})

test('lt_score 接入标题表：报告有块、JSON 有 readerExperience、总分不变', () => {
  const bodyRows = [
    { para: 1, text: '夜里下起了雨。' },
    { para: 2, text: '他把窗关上，屋里安静下来。' },
    { para: 3, text: '桌上的茶已经凉了。' },
  ]
  const withTitle = scorePiece({
    title: '苟成神君，宗门让我入赘吧',
    bodyRows,
    answers,
    titleSignals,
    bodySignals: { focus: { level: '低', why: '主次不分' }, qualityLevel: '中', atmosphereLevel: '中' },
    depth: 'light',
  })
  const withoutTitle = scorePiece({ bodyRows, depth: 'light' })
  assert.match(withTitle.report, /## 阅读体验·标题（分档，不是分数）/)
  assert.match(withTitle.report, /行动方向/)
  assert.match(withTitle.report, /边界/)
  assert.doesNotMatch(withTitle.report, /undefined|NaN/)
  assert.doesNotMatch(withoutTitle.report, /undefined|NaN/)
  assert.ok(withTitle.json.readerExperience?.title)
  const quality = withTitle.json.readerExperience.title.rows.find((r) => r.id === 'quality')
  assert.notEqual(quality.articleSide.level, '未测')
  assert.equal(withTitle.total, withoutTitle.total)
  assert.doesNotMatch(withTitle.report, /必须看|可忽略/)
})
