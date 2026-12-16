/**
 * End-to-end test of the "the user only pastes the article" path.
 *
 * The agent reads the piece and writes one `annotation` object covering every
 * kind it can judge; this test assembles exactly that from the sample's
 * annotation files and passes it through `lt_score` as JSON text. It is the only
 * test that exercises the annotation parser, which is why it exists separately
 * from the parity suite (that one calls `scorePiece` directly).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from '../index.js'
import { readStream } from '../lib/core.js'
import { collapseRepeats } from '../lib/score.js'

// `URL.pathname` yields `/C:/...%E6%83%85...` on Windows — percent-encoded and
// with a leading slash — so it must go through fileURLToPath before use.
const S = fileURLToPath(new URL('../test/fixtures/samples/', import.meta.url))
const load = (f) => readStream(new URL(`./fixtures/samples/${f}`, import.meta.url))

const jsonByText = new Map()
const tools = () => {
  const reg = []
  plugin.apply({ tools: { register: (t) => reg.push(t) } })
  const score = reg.find((t) => t.name === 'lt_score')
  if (score) {
    const raw = score.execute
    score.execute = async (args) => {
      const r = await raw.call(score, args)
      if (r?.json) jsonByText.set(r.text, r.json)
      return r
    }
  }
  return reg
}

const bodyRows = load('body.jsonl').map((r) => ({
  para: Number(r.para_id ?? r.para),
  text: String(r.text ?? ''),
}))
const body = bodyRows.map((r) => r.text).join('\n')

const fullAnnotation = () => ({
  paras: load('annotation.jsonl').map((r) => ({
    ...r,
    para: Number(r.para ?? r.para_id),
    strength: Number(r.strength ?? 0),
    direction: Number(r.direction ?? 0),
  })),
  foreshadowing: load('foreshadowing.jsonl'),
  carriers: load('carriers.jsonl'),
  logic: load('logic.jsonl'),
  theme: JSON.parse(readFileSync(join(S, 'theme.json'), 'utf8')),
})

test('a full annotation reproduces the fully-measured score', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ending = load('ending.jsonl')[0] ?? null

  const { text } = await score.execute({
    title: '示例',
    body,
    annotation: JSON.stringify(fullAnnotation()),
    ending: ending ? JSON.stringify(ending) : undefined,
  })

  // 78.69 是旧的五类分类下的分。2026-11-13 换成作者的六类（景/物/人/事/心理/环境）
  // 并加了「无」表示没有描写对象之后，共鸣从 0.66 降到 0.53：那个「其他」原本当了
  // 一种维度，把维度数顶到 5/5。现在是 4/6，且心理占 61%。分数降了 1.24，是因为
  // 原来虚高的那部分被挤掉了，不是判据变严。
  //
  // 2026-11-14 又变了两处：暗线位置分改成「按交集点归一」（+0.45），
  // 笑料在没喜剧密度时报未测（分母 100 → 98），加一起总分落在 77.29 / 98.00。
  assert.match(text, /77\.29 \/ 98\.00/, '总分应为 77.29 / 98.00（笑料未测，分母少 2）')
  assert.match(text, /\+10\.20 \/ 20/, '额外加分应为 +10.20')
  assert.match(text, /「直接终结」拿不到形式分/, '结尾形式 0 分要说清是有意的，不是漏算')
  // 笑料这一项没喜剧密度就报未测（0.58 个/千字），所以这里会有且只会有它。
  assert.match(text, /\*\*笑料与梗\*\* — 只找到 1 个笑点（少于 2 个）/, '笑料该因样本不够报未测')
  // The reading is the caller's own, and the report has to admit it.
  assert.match(text, /标注是你自己写的/, '必须声明这是调用者自己的阅读')
  assert.match(text, /不是独立第三方的/, '必须说清它不是独立读数')
})

test('a partial annotation measures only what it covers', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = { paras: fullAnnotation().paras }

  const { text } = await score.execute({ body, annotation: JSON.stringify(ann) })

  // Paragraph annotation alone cannot answer the other five questions.
  assert.match(text, /## 未测项/, '只给段落标注时应有未测项')
  assert.match(text, /\*\*伏笔\*\* —/, '伏笔该报未测')
  assert.match(text, /\*\*逻辑\*\* —/, '逻辑该报未测')
  // Measured items must not appear in the unmeasured list.
  assert.ok(!/\*\*氛围铺垫\*\* —/.test(text), '氛围有段落标注就该测')
  assert.match(text, /\*\*笑料与梗\*\* — 只找到 \d+ 个笑点（少于 2 个）/, '笑料要因样本不够报未测，而不是给分')
  // And the signature lists only what was actually supplied.
  assert.match(text, /标注是你自己写的（段落）/, '署名应只列实际给的部分')
})

test('a bare paragraph array still works', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({
    body,
    annotation: JSON.stringify(fullAnnotation().paras),
  })
  assert.match(text, /语言文字/, '老的数组形态必须继续可用')
})

test('no annotation leaves six items unmeasured, not zero', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body })

  assert.match(text, /## 共鸣 —— 没测/, '没有标注时共鸣该报没测')
  assert.ok(!/## 共鸣 1\.00/.test(text), '不该把「没看过」印成 1.00')
  // The joke item must blame the annotation, never the body.
  assert.match(text, /笑料需要段落标注/, '笑料该说缺标注')
  assert.ok(!/没有正文/.test(text), '正文明明给了，不许说没有正文')
})

test('malformed annotation is reported, not swallowed', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body, annotation: '{not json' })
  assert.match(text, /不是合法 JSON/, '坏 JSON 要明说')
  assert.match(text, /正文已经收到/, '正文没丢要说清楚')
})

test('a fabricated quote is rejected instead of misplaced', async () => {
  // The quote is the only thing tying a judgement to a position, so a quote
  // that cannot be found must fail loudly rather than land on paragraph 1.
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({
    body,
    annotation: JSON.stringify({ hooks: [{ plant: '这句话正文里绝对没有', resolve: '沾泥的袖口' }] }),
  })
  assert.match(text, /正文里找不到/, '找不到的引用要报错')
  assert.ok(!/## 总分/.test(text), '有解析问题时不该给出分数')
})

test('paragraphs need no explicit numbers — array order is the order', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const paras = load('annotation.jsonl').map((r) => ({
    s: r.strength, d: r.direction, f: r.function, t: r.dtype,
  }))
  const { text } = await score.execute({
    body,
    annotation: JSON.stringify({ paras }),
  })
  // Atmosphere needs at least four paragraphs; without positions being resolved
  // it would report "0 段" and drop out of the denominator.
  assert.ok(!/只有 0 段/.test(text), '数组顺序应该被当成段号')
  assert.match(text, /氛围铺垫 \d/, '氛围该在分项里')
  assert.ok(!/\*\*氛围铺垫\*\* —/.test(text), '氛围不该出现在未测项里')
})

test('an empty body is declined politely', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body: '   \n  \n' })
  assert.match(text, /没有收到正文/, '空正文要友好拒绝')
})

test('an unsplit block is scored and labelled, not refused', async () => {
  // An earlier version refused to score this. That was wrong: "one long
  // paragraph" is itself something the tool measures — paragraph structure and
  // the reading-experience coefficient read it directly — so refusing made the
  // most severe case the one case that never got scored.
  const score = tools().find((t) => t.name === 'lt_score')
  const block = '雨下了整整三天，屋檐的水连成一条线。我坐在门槛上，看那条线把院子分成两半。'
    + '第四天早上，雨停了。太阳出来的时候，我听见隔壁传来锯木头的声音。'
    + '他们终于要把那棵老槐树砍了。我没有出去看。'
    + '雨停了以后院子里很亮，槐树的影子还在，但是树已经不在了。'
    + '我忽然想起小时候爬过那棵树，树杈上有个鸟窝，我掏过一次，里面什么也没有。'
  assert.ok(block.length > 120, `这段要够长才会被标注，现在 ${block.length} 字`)

  const { text } = await score.execute({ body: block })
  assert.match(text, /这篇是一整段/, '要说明是按原样算的')
  assert.match(text, /没有分段/, '要指出没分段')
  assert.match(text, /## 总分/, '仍然要给分')
  // The reading-experience coefficient is the part that should react.
  assert.match(text, /×0\.\d+/, '阅读体验系数该被压低')
})

test('the same text split into paragraphs does get scored', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const split = [
    '雨下了整整三天，屋檐的水连成一条线。',
    '我坐在门槛上，看那条线把院子分成两半。',
    '第四天早上，雨停了。',
    '太阳出来的时候，我听见隔壁传来锯木头的声音。',
    '他们终于要把那棵老槐树砍了。',
    '我没有出去看。',
  ].join('\n')
  const { text } = await score.execute({ body: split })
  assert.ok(!/没有分段/.test(text), '分好段就不该拦')
  assert.match(text, /## 总分/, '应该给出分数')
})

test('a genuinely short single paragraph is not refused', async () => {
  // The guard must not punish a real one-paragraph piece, such as a poem.
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body: '下雨了。' })
  assert.ok(!/没有分段/.test(text), '一句话不该被判成没分段')
  assert.match(text, /## 总分/)
})

// ── the compact four-character encoding ──────────────────────
// It exists because the object form costs ~2900 characters for 88 paragraphs
// and the token form costs ~440. The tests pin both: they must score the same,
// and a short or malformed input must fail loudly rather than shift silently.

const tokenForm = () => {
  const dir = (d) => (d > 0 ? '+' : d < 0 ? '-' : '0')
  return load('annotation.jsonl')
    .map((r) => `${r.strength}${dir(r.direction)}${String(r.function)[0]}${String(r.dtype)[0]}`)
    .join(' ')
}

const atmosphereRow = (text) => (text.match(/\| 氛围铺垫 \| [\d.]+ \| [\d.]+ \| \*\*\d+%\*\*/) ?? [])[0]

test('the token form scores exactly like the object form', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const objects = load('annotation.jsonl').map((r) => ({
    s: r.strength, d: r.direction, f: r.function, t: r.dtype,
  }))

  const a = await score.execute({ body, annotation: JSON.stringify({ paras: objects }) })
  const b = await score.execute({ body, annotation: JSON.stringify({ paras: tokenForm() }) })
  const c = await score.execute({ body, annotation: JSON.stringify({ paras: tokenForm().split(' ') }) })

  assert.equal(atmosphereRow(b.text), atmosphereRow(a.text), '字符串编码应该和对象数组同分')
  assert.equal(atmosphereRow(c.text), atmosphereRow(a.text), '字符串数组也应该同分')
  assert.ok(!/标注没读进去/.test(b.text), '编码不该报错')
})

test('the token form is much smaller than the object form', () => {
  const objects = JSON.stringify(
    load('annotation.jsonl').map((r) => ({ s: r.strength, d: r.direction, f: r.function, t: r.dtype })),
  )
  const tokens = JSON.stringify(tokenForm())
  assert.ok(
    tokens.length < objects.length * 0.3,
    `token 形态应该小得多：${tokens.length} vs ${objects.length}`,
  )
})

test('dropping a paragraph fails instead of shifting everything', async () => {
  // The danger with a short code is a silent off-by-one: every paragraph after
  // the gap would take its neighbour's values and the score would look fine.
  const score = tools().find((t) => t.name === 'lt_score')
  const short = tokenForm().split(' ').slice(0, -1).join(' ')
  const { text } = await score.execute({ body, annotation: JSON.stringify({ paras: short }) })
  assert.match(text, /给了 87 段，正文有 88 段/, '少一段要明确报出来')
  assert.ok(!/## 总分/.test(text), '段数对不上时不该给分')
})

test('a malformed token names its position', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const bad = tokenForm().split(' ')
  bad[3] = '9X乱来'
  const { text } = await score.execute({ body, annotation: JSON.stringify({ paras: bad.join(' ') }) })
  assert.match(text, /paras\[3\]/, '要指出第几个 token')
  assert.match(text, /格式不对/, '要说清是格式问题')
})

// ── 描写判法：台阶 / 菜单 ─────────────────────────────────────
// The author's point (2026-11-13): 声音 and 心理 are 台阶 — there is an order,
// so a higher step is better. 视觉 is 菜单 — the angles are side by side, so
// "第三级不一定更好". 音乐 cannot be translated at all. Two rulers that must not
// be swapped: asking one for the other's shape must fail loudly instead of being
// scored as a guess.
//
// The prose this exercises lives in `test/fixtures/demo/`, not in this file:
// **测试用的文本不随包发布**（作者的规矩），所以测试源码里也不留正文。
const demoBodyRows = readStream(new URL('./fixtures/demo/body.jsonl', import.meta.url))
const measureBody = demoBodyRows.map((r) => r.text).join('\n')

const measureCarriers = (extra) => [
  { at: '末班车还有二十分钟', what: '车', ok: true, ...extra },
  { at: '候车亭的灯坏了一半', what: '灯', ok: true, ...extra },
  { at: '有个女人抱着一只纸箱', what: '纸箱', ok: true, ...extra },
  // One carrier that did not land: it stays out of the 判法 table, and it keeps
  // the coverage below 1 so a 判法 change would be visible as a score change.
  { at: '车门开了', what: '（没有承载物）', ok: false, reason: '收尾只有动作，没有东西接住' },
]

const totalOf = (text) => {
  const m = text.match(/([\d.]+) \/ ([\d.]+)。/)
  return m ? Number(m[1]) : NaN
}

test('both rulers only report — neither moves the score', async () => {
  // The author's 描述 basis is still being written, so a level must not turn into
  // a weight here: whatever the agent marks, the number has to stay put until he
  // says how a step should count.
  const score = tools().find((t) => t.name === 'lt_score')
  const run = async (extra) => {
    const { text } = await score.execute({
      body: measureBody,
      annotation: JSON.stringify({ carriers: measureCarriers(extra) }),
    })
    return { n: totalOf(text), text }
  }

  const plain = await run(null)
  const menu = await run({ chan: '视觉', angles: ['光影'] })
  const stair = await run({ chan: '声音', level: 3 })

  assert.equal(menu.n, plain.n, `菜单判法不该改分数：${plain.n} -> ${menu.n}`)
  assert.equal(stair.n, plain.n, `台阶判法也不该改分数：${plain.n} -> ${stair.n}`)

  // …but the reading itself must still show up, or the annotation is pointless.
  assert.match(stair.text, /### 描写判法/, '报告要说清读到了什么')
  assert.match(stair.text, /最高第 3 级/, '要说清走到哪一级')
  assert.match(stair.text, /细节\+比喻/, '要写出级名')
  assert.match(stair.text, /只报读数，不进分/, '要说清判法现在不进分')
  assert.match(menu.text, /光影/, '菜单要报用了哪几个角度')
})

test('giving a 菜单 channel a level is refused, not scored', async () => {
  // This is the whole point of the split: 视觉 has no third step that is better
  // than the second, so a level there is the wrong kind of number.
  const score = tools().find((t) => t.name === 'lt_score')
  const carriers = [{ at: '雨下了一夜', what: '雨', ok: true, chan: '视觉', level: 2 }]
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify({ carriers }) })
  assert.match(text, /菜单/, '要指出这是菜单判法')
  assert.match(text, /没有级数这回事/, '要说清菜单没有级数')
  assert.ok(!/## 总分/.test(text), '报错时不该出分')
})

test('each wrong 判法 shape names the right fix', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const at = '雨下了一夜'
  const cases = [
    [{ chan: '声音', angles: ['细节'] }, /台阶/, '台阶没有角度'],
    [{ chan: '声音' }, /给级数/, '台阶缺级数'],
    [{ chan: '视觉' }, /角度/, '菜单缺角度'],
    [{ chan: '音乐', level: 1 }, /特殊/, '音乐不比高低'],
    [{ chan: '嗅觉' }, /判法表/, '判法表里没有的通道'],
  ]
  for (const [extra, want, why] of cases) {
    const carriers = [{ at, what: '雨', ok: true, ...extra }]
    const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify({ carriers }) })
    assert.match(text, want, why)
    assert.ok(!/## 总分/.test(text), `${why}：有解析问题时不该给分`)
  }
})

test('the schema doc states the two rulers and the 菜单 prohibition', async () => {
  const schema = tools().find((t) => t.name === 'lt_schema')
  const { text } = await schema.execute({ body: measureBody })
  assert.match(text, /台阶/, '要讲台阶判法')
  assert.match(text, /菜单/, '要讲菜单判法')
  assert.match(text, /不许给 level/, '菜单不许给级数要写死')
  assert.match(text, /扣分侧永远只问落没落住/, '扣分侧和判法无关要写清')
})

test('结论行同时给「丢分最多」和「得分率最低」', async () => {
  // 只报一个会把人往错的方向推：满分 40.75 的氛围几乎是恒定拿「丢分最多」，
  // 而真正该改的可能是得分率最低的小项（作者 2026-11-14 实测）。
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({
    body: measureBody,
    annotation: JSON.stringify({ carriers: measureCarriers(null) }),
  })
  assert.match(text, /丢分最多：.+；得分率最低：.+（\d+%）/, '两个候选都要给')
})

test('衔接的说明带上「自动判的覆盖率」', async () => {
  // 待核查的组被踢出分母，所以「100%」只覆盖看得见的那部分——报告得说清。
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body })
  const j = jsonOf(text)
  const join = j.scores.items.find((x) => x.key === 'cohesion' || x.label.includes('衔接'))
  assert.match(join?.detail ?? '', /自动判的只覆盖 \d+% 的相邻段/, '覆盖率要在 JSON 的衔接读数里')
})

test('没有长伏笔时，说清加分上限', async () => {
  // 短篇拿不到「长伏笔内外结合」那 6 分，不写清就会被读成「没亮点」。
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({
    body: measureBody,
    ending: JSON.stringify({ form: '直接终结', trend: '顺势' }),
  })
  assert.match(text, /能拿到的加分上限是 \*\*10 \/ 20\*\*/, '要说明这 6 分是项没开，不是没写好')
})

test('角色是特殊判法：只报交付哪一层，给 level 直接报错', async () => {
  // 作者 2026-11-17：角色的总判据是「和现实中的人/群体有没有类比联系」，
  // 三层（背景/节点/细节）只报交付形式，不比高低。
  const score = tools().find((t) => t.name === 'lt_score')
  const body = [
    '他进门时把伞收得很慢。',
    '屋里没人，桌上的碗缺了一个口。',
    '他伸手碰了碰那个豁口，又缩回去。',
  ].join('\n')

  const ok = await score.execute({
    body,
    annotation: JSON.stringify({
      carriers: [{ at: '桌上的碗缺了一个口', what: '碗', chan: '角色', way: '细节' }],
      ending: { form: '直接终结', trend: '顺势' },
    }),
  })
  assert.doesNotMatch(ok.text, /标注没读进去/)

  const bad = await score.execute({
    body,
    annotation: JSON.stringify({
      carriers: [{ at: '桌上的碗缺了一个口', what: '碗', chan: '角色', level: 2 }],
      ending: { form: '直接终结', trend: '顺势' },
    }),
  })
  assert.match(bad.text, /角色 是特殊判法/, '给 level 要按特殊判法拒收')
})
test('报告第一屏：失败与待改进 + 三行摘要，分项不在最前', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body, annotation: JSON.stringify(fullAnnotation()) })
  const at = (s) => text.indexOf(s)
  assert.ok(at('## 失败与待改进（先看这里）') >= 0, '第一屏要有失败清单')
  assert.ok(at('## 三行摘要') > at('## 失败与待改进（先看这里）'), '失败后面跟三行摘要')
  assert.ok(at('## 总分') > at('## 三行摘要'), '摘要后才给总分')
  assert.ok(at('## 分项') > at('## 三行摘要'), '分项不许先出现')
  assert.match(text, /- 规模与深度：/, '三行摘要第一行')
  assert.match(text, /- 最该看：①/, '三行摘要第二行')
  assert.match(text, /- 核验结论：/, '三行摘要第三行')
})
test('标注的逻辑链段落群会被采用；写错了逐条报错', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = fullAnnotation()
  const okAnn = { ...ann, groups: [[1, 44], [45, 88]] }
  const ok = await score.execute({ body, annotation: JSON.stringify(okAnn) })
  const j = jsonOf(ok.text)
  assert.deepEqual(j.anchors.groups.map((g) => g.paras), [[1, 44], [45, 88]], '给了群就用标注的群')
  assert.equal(j.l1.groupSource, '标注（非意象）')
  assert.match(ok.text, /段落群/, '报告要出段落群')

  const badGroups = await score.execute({
    body,
    annotation: JSON.stringify({ ...ann, groups: [[5, 10]] }),
  })
  assert.match(badGroups.text, /groups/, '群写错要报 error')
  assert.match(badGroups.text, /覆盖/, '没覆盖全文要说清楚')
})

test('未测项必须带判断依据', async () => {
  // 作者 2026-11-15：凡是出不了分、或者出分细化不了的地方，都要给出判断依据，
  // 交给使用插件的 DSH 自己判——不是只丢一句「未测」了事。
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({
    body,
    annotation: JSON.stringify(fullAnnotation()),
  })
  assert.match(
    text,
    /- \*\*笑料与梗\*\* — [^\n]+\n {2}- \*\*你自己判\*\*：/,
    '未测项下面要写清 DSH 该看什么',
  )
})

test('a repeated complaint collapses into a count instead of burying the rest', async () => {
  // The 1091-paragraph test fired 「前面 3 段全是铺垫」 304 times, and the 12-line
  // 「哪里会掉队」 list filled up with that one complaint while 断句/臃肿/逻辑
  // never showed. Two samples stay; the rest become a number.
  const hits = Array.from({ length: 300 }, (_, i) => ({
    item: '氛围铺垫',
    para: i + 1,
    text: `段${i + 1} 前面 3 段全是铺垫，密到不自然——抽掉一段，让读者自己走一步`,
  }))
  hits.push({ item: '语言文字', para: 7, text: '段 7 一句 50 字里挤了 4 个带主语的分句' })

  const out = collapseRepeats(hits)
  assert.equal(out.length, 4, '两条样例 + 一条同类计数 + 另一类那一条')
  assert.ok(out.some((h) => /同类还有 298 处/.test(h.text)), '其余 298 处折叠成计数')
  assert.ok(out.some((h) => h.item === '语言文字'), '别类的问题不许被淹掉')
})

test('lt_demo cannot be mistaken for a real analysis', async () => {
  // The demo output is a complete, plausible report. An agent in a hurry would
  // hand it over as the analysis of whatever the user pasted, so the banner has
  // to come first and say both things: this is an archive, and the article is
  // not in the package.
  const demo = tools().find((t) => t.name === 'lt_demo')
  const { text } = await demo.execute({})
  assert.match(text, /存档报告/, '要明说是存档')
  assert.match(text, /不是对你提交的文章的分析/, '要明说不是用户的文章')
  assert.match(text, /没有随包发布/, '要说明正文不在包里')
  assert.ok(
    text.indexOf('存档报告') < text.indexOf('## 总分'),
    '警示要在报告前面',
  )
})

test('the schema doc warns that its examples are placeholders', async () => {
  const schema = tools().find((t) => t.name === 'lt_schema')
  const { text } = await schema.execute({})
  assert.match(text, /占位符，照抄会报/, '没给正文时必须说清示例是假的')
})

test('the schema doc examples actually resolve against the supplied body', async () => {
  // The manual must not be the thing that causes the first error. Whatever
  // quotes it prints alongside a body have to locate in that same body.
  const schema = tools().find((t) => t.name === 'lt_schema')
  const score = tools().find((t) => t.name === 'lt_score')

  const { text: doc } = await schema.execute({ body })
  assert.match(doc, /真截出来的/, '给了正文就该用真引用')

  const example = JSON.parse(doc.match(/```json\n([\s\S]*?)\n```/)[1])
  const copied = {
    hooks: [{ plant: example.hooks[0].plant, resolve: example.hooks[0].resolve, quality: 0.9, layers: 2 }],
    carriers: [{ at: example.carriers[0].at, what: '示例物' }],
    chains: [{ cause: example.chains[0].cause, effect: example.chains[0].effect }],
  }

  const { text: scored } = await score.execute({ body, annotation: JSON.stringify(copied) })
  assert.ok(!/标注没读进去/.test(scored), '照抄示例不该失败：' + scored.slice(0, 300))
  assert.match(scored, /## 总分/, '照抄示例应该能出分')
})

// ── 十一步流水线 / 炼卡 / 心理五类 / 结构化 JSON（0.5.8）───
//
// 作者 2026-12-01 亲手定了顺序：全局 → 抽线 → 炼"卡" → 锚定节点 → 以节点为中心划分段落群
// → 扩大成剧情段 → 再扩大成故事 → 段与段 → 句与句 → 句内结构 → 其他更细。
// 这几条钉住的是**顺序与闸门**（上层没定不许判下层），以及卡与线同级、故事只有两种规模。

/** 演示样文（自写，8 段）的段落标注：给出全局曲线，才定得下后面的位置。 */
const DEMO_TOKENS = ['10交无', '1-铺环', '1-铺人', '20铺人', '2-铺人', '2-释心', '2+蓄环', '3-转无']
const demoAnn = (extra = {}) => ({ paras: DEMO_TOKENS.join(' '), ...extra })

/** 0.5.15 结构测试用：章 + 两段群 + 两张意象卡 + 一条事件卡；保证 L1/L2 能推到四级。 */
const structuredAnn = (extra = {}) => {
  const { cards: extraCards = [], ...rest } = extra
  return demoAnn({
    chapters: [
      { from: 1, to: 4, summary: '等', startsUnit: true },
      { from: 5, to: 8, summary: '走', endsUnit: true },
    ],
    groups: [[1, 4], [5, 8]],
    cards: [
      { kind: '意象', name: '灯', states: [1, 2, 3, 4].map((para) => ({ para, state: '灯' })) },
      { kind: '意象', name: '车', states: [5, 6, 7, 8].map((para) => ({ para, state: '车' })) },
      { kind: '事件', name: '末班车', states: [{ para: 1, state: '还在等' }, { para: 8, state: '已经走了' }] },
      ...extraCards,
    ],
    ...rest,
  })
}

/** 从 lt_score 的 json 字段取结构化读数；旧内联 JSON 只作回退。 */
const jsonOf = (x) => {
  if (x && typeof x === 'object' && x.json) return typeof x.json === 'string' ? JSON.parse(x.json) : x.json
  if (typeof x === 'string' && jsonByText.has(x)) {
    const v = jsonByText.get(x)
    return typeof v === 'string' ? JSON.parse(v) : v
  }
  const m = String(x ?? '').match(/\n```json\n([\s\S]*?)\n```/)
  if (m) return JSON.parse(m[1])
  assert.fail('lt_score 要返回 json 字段（正文不内联全量 JSON）')
}

const stepStatus = (j) => Object.fromEntries(j.steps.map((s) => [s.id, s.status]))

test('没有标注时：L1 核心树未测，核验链停，文字层仍定', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body: measureBody })
  const j = jsonOf(text)
  assert.equal(j.l1.chapterStatus, '未测')
  assert.equal(j.l1.coreStatus, '未测')
  assert.equal(j.verification.statuses.L8, '未测')
  assert.equal(j.verification.statuses.L7, '未测')
  assert.equal(j.verification.statuses.L6, '未测')
  assert.equal(j.verification.statuses.L5, '未测')
  assert.ok(j.failures.length >= 1, '失败清单要有内容')
  assert.match(text, /## 失败与待改进/)
  assert.match(text, /## 三行摘要/)
  assert.match(text, /核验/)
  assert.doesNotMatch(text, /找节点/)
})

test('判定顺序十步：新名字，L5~L8 是核验', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(demoAnn()) })
  const j = jsonOf(text)
  assert.deepEqual(
    j.steps.map((s) => s.name),
    ['全文', '抽线 + 炼卡', '线关联 + 卡组网', '线 × 卡（按位置）', '节点核验',
      '段落群核验', '单元剧情核验', '单元故事核验（含全文闭合）', '手法', '文字'],
  )
  assert.match(text, /十步 L1→L10/, '报告要写十步顺序')
  assert.doesNotMatch(text, /找节点/)
})

test('L1 核心树 + L2 节点归属都渲染出来', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(structuredAnn()) })
  const j = jsonOf(text)

  assert.ok(j.l1.unitPlotCores.length >= 1, 'L1 要有单元剧情核心')
  assert.ok(j.l1.unitPlots.length >= 1, 'L1 要有单元剧情')
  assert.equal(j.l1.unitStories.length, 1, 'L1 要有单元故事')
  assert.ok(j.l1.wholeCore, 'L1 要有全文核心')
  assert.ok(j.l2.nodes.length >= 1, 'L2 要有节点')
  for (const n of j.l2.nodes) {
    assert.ok(n.coreId && n.unitPlotId, `节点 ${n.id} 要归属核心/单元剧情`)
    assert.equal(n.belongsTo?.coreId, n.coreId)
  }
  assert.match(text, /## L1 全文/)
  assert.match(text, /### 节点归属/)
  assert.match(text, /所属单元剧情/)
  assert.match(text, /曲线（从 L1 核心过程推，不重扫段落）/)
})

test('炼卡：卡与线同级，而且卡是「一路在补」的时间线', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = demoAnn({
    cards: [
      {
        kind: '角色',
        name: '她',
        // 卡组：同一角色在时间线各点的状态
        states: [
          { at: '有个女人抱着一只纸箱站在站牌底下', state: '抱着纸箱等末班车' },
          { at: '她低头看了很多次表', state: '在等一件不能错过的事' },
          { at: '车门开了，她没上', state: '等的不是这班车' },
        ],
      },
      // 这一处用到了他的底账，但卡组到第 8 段才交代——先出场后交底
      {
        kind: '角色',
        name: '我',
        states: [{ at: '车门开了，她没上，我也没上', state: '没想好要去哪儿' }],
        breaks: [{ at: '我说嗯，其实我没想好要去哪儿', why: '到结尾才交底' }],
      },
      { kind: '关系', name: '她—我', states: [{ at: '我说嗯，其实我没想好要去哪儿', state: '两个陌生人' }] },
    ],
    psych: [
      { kind: '侧写', at: '我数着地砖上的裂缝', dir: -1, lv: 1 },
      { kind: '侧写', at: '车门开了，她没上，我也没上', dir: -1, lv: 3 },
    ],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)

  assert.equal(stepStatus(j).extract, '定', '给了卡，抽线+炼卡就定了')
  assert.equal(j.anchors.cards.length, 3)
  // 卡不是一张张卡，是带时间戳的卡组：状态序列 + 状态变化都要进 JSON
  const she = j.anchors.cards.find((c) => c.name === '她')
  assert.ok(she.states.length >= 3, '卡组要能带多个时间点的状态')
  assert.ok(she.states.every((x) => Number.isFinite(x.para) && 'state' in x), '每个状态都带时间戳和状态描述')
  assert.equal(she.changes.length, 2, '两次状态变化要数出来')
  assert.match(text, /卡组「她」：段 4/, '报告要画出卡组的时间线')
  assert.match(text, /2 次状态变化|只有一个状态/, '卡组要按「变没变」给档位')

  // 卡与线同级：线里没有卡，锚点里卡和线并排
  assert.ok(Array.isArray(j.anchors.lines) && Array.isArray(j.anchors.cards))
  assert.match(text, /卡和线\*\*同级\*\*|卡和线同级/)
  // 关系 / 互动网络属于「卡」这边：它是关系卡推出来的读数，不是一条线
  assert.ok(j.anchors.cards.some((c) => c.kind === '关系'), '关系卡要进卡')
  assert.ok(!j.anchors.lines.some((l) => l.name.includes('关系')), '关系网不该出现在抽线里')
  assert.match(text, /关系网/, '关系卡要读成关系网')
  // 交叉校验的预警要出来
  assert.match(text, /预警（和底账对不上）/, '和卡对不上要报成预警')
})

test('线只留贯穿全文的：剧情（明+暗）/ 氛围 / 角色 / 心理 / 逻辑 / 时间', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = demoAnn({
    // 线从整体抽离：先给一句「整条怎么走」+ 转向点；下面的事件/心理点只用来校准。
    lines: [
      { name: '剧情', whole: '静水一条：等、虚惊、谁也没走', turns: [{ at: '车来得很慢，灯远远地扫过来', dir: 1, note: '虚惊' }, { at: '车门开了，她没上，我也没上', dir: -1, note: '都不走' }] },
      { name: '心理', whole: '从麻木到收紧', turns: [{ at: '我说嗯，其实我没想好要去哪儿', dir: -1, note: '往里收' }] },
      { name: '角色', whole: '从头到尾没有变化' },
      { name: '逻辑', whole: '一条很薄的因果链：等 → 谁也没走' },
      { name: '时间', whole: '正叙到底，没有倒插' },
      { name: '暗线', whole: '没有明写的第二条线' },
    ],
    psych: [
      { kind: '侧写', at: '我数着地砖上的裂缝', dir: -1, lv: 1 },
      { kind: '侧写', at: '车门开了，她没上，我也没上', dir: -1, lv: 3 },
    ],
    logic: [{
      cause: '末班车还有二十分钟',
      effect: '车门开了，她没上，我也没上',
      setup: '候车亭的灯坏了一半',
      middle: '她低头看了很多次表',
      order: '正叙',
      origin: '天然',
    }],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)
  const names = j.anchors.lines.map((l) => l.name)

  for (const want of ['剧情线·明线', '氛围线', '心理线', '角色线', '剧情线·暗线', '逻辑线', '时间线']) {
    assert.ok(names.includes(want), `线里缺 ${want}`)
  }
  // 作者点名「不能当线看」的几样，一条都不许出现在线里
  for (const never of ['伏笔线', '衔接线', '笑点线', '意象线', '关系 / 互动网络']) {
    assert.ok(!names.includes(never), `${never} 不是线，不该出现在抽线里`)
  }
  // 剧情线和氛围线是两条，不能合成一条
  assert.ok(names.includes('剧情线·明线') && names.includes('氛围线'), '剧情线和氛围线要分开')
  // 线从整体抽离：声明的整体走向要原样报出来
  assert.match(text, /整体「静水一条：等、虚惊、谁也没走」/, '要报每条线的整体抽象')
  assert.match(text, /转向点：/, '要报转向点')
  assert.match(text, /校准（细部点只校准方向，不拼线）/, '细部点只在校准，不拼线')
})

test('伏笔不是线：落在单元剧情上；贯穿全文的会被点成「其实是暗线」', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = demoAnn({
    foreshadowing: [
      { plant: '她低头看了很多次表', resolve: '车门开了，她没上，我也没上', quality: 0.8, layers: 1 },
      { plant: '候车亭的灯坏了一半', resolve: '车来得很慢，灯远远地扫过来', quality: 0.9, layers: 2 },
    ],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)
  assert.ok(!j.anchors.lines.some((l) => l.name.includes('伏笔')), '抽线里不该有伏笔线')
  assert.match(text, /伏笔 2 处/, '伏笔要在单元剧情那一层报')
  assert.match(text, /说是暗线|其实是暗线/, '贯穿全文的伏笔要被点成暗线')
  assert.match(text, /单元剧情/, '用统一层级称呼')
  assert.doesNotMatch(text, /剧情段/)
})

test('卡这边的环境卡：天气是时间线和环境卡相交的结果', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = demoAnn({
    cards: [
      { kind: '环境', name: '冬夜的站台', states: [{ at: '候车亭的灯坏了一半', state: '又冷又暗' }] },
    ],
    logic: [{
      cause: '末班车还有二十分钟',
      effect: '车门开了，她没上，我也没上',
      order: '正叙',
      origin: '天然',
    }],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  assert.match(text, /天气/, '要报「天气」这条相交读数')
  assert.match(text, /相交|两边都有/, '环境卡有时间线支撑时，天气才有依据')
})

test('心理曲线补上之后，L2 节点仍归属核心；手法两节仍渲染', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = structuredAnn({
    psych: [
      { kind: '侧写', at: '我数着地砖上的裂缝', dir: -1, lv: 1 },
      { kind: '侧写', at: '我说嗯，其实我没想好要去哪儿', dir: -1, lv: 3 },
    ],
    devices: [{ at: '车来得很慢，灯远远地扫过来', inner: '我说嗯，其实我没想好要去哪儿' }],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)

  assert.ok(j.l2.nodes.length)
  assert.ok(j.l2.nodes.every((n) => n.belongsTo?.coreId && n.belongsTo?.unitPlotId))
  assert.match(text, /## L5 节点核验/)
  assert.match(text, /手法一：心理五类/)
  assert.match(text, /手法二：节点三手段/)
  assert.match(text, /转移注意力、防平滑|衔接与解释、收束同步/)
})

test('心理手法的读数：每类的坑单独点名', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = demoAnn({
    psych: [
      // 只有状态展示，没有背景也没有结果——不算直接心理描写
      { kind: '直接', at: '我说嗯，其实我没想好要去哪儿', n: 5 },
      // 没有启动词的「间接」：只是普通描写
      { kind: '间接', at: '她低头看了很多次表', anchor: '常识型' },
      // 幻觉缺破幻点
      { kind: '幻觉', at: '我数着地砖上的裂缝', sub: '无中生有', enter: '末班车还有二十分钟' },
      // 错觉带了入幻点＝标错了类型；也没写被击穿
      { kind: '错觉', at: '候车亭的灯坏了一半', enter: '末班车还有二十分钟', back: false },
      // 侧写只有一处＝单独使用
      { kind: '侧写', at: '车门开了，她没上，我也没上', dir: -1, lv: 2 },
    ],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  assert.match(text, /只有状态展示/, '单句状态不算直接心理描写')
  assert.match(text, /超限/, '同群同义展示五次要报超限')
  assert.match(text, /没标启动词/, '没有启动词就不是锚定物')
  assert.match(text, /缺破幻点/, '幻觉缺破幻点要说')
  assert.match(text, /标错了类型/, '错觉带入幻点要按标错类型报，而不是当格式错误拒收')
  assert.match(text, /单独使用/, '侧写只有一处就是单独使用')
  assert.match(text, /只出读数，不进分/, '心理是判法，不进分')
  assert.match(text, /不在节点上/, '离节点远的手法要报出来（作者：手法挂在节点上）')
})

test('心理/卡的标注形状写错会被拒收，并指到改法', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const bad = await score.execute({
    body: measureBody,
    annotation: JSON.stringify(demoAnn({ psych: [{ kind: '台阶', at: '车门开了' }] })),
  })
  assert.match(bad.text, /不是合法值/, 'kind 只能五类之一')
  assert.match(bad.text, /台阶/, '要说清旧台阶作废')
  assert.ok(!/## 总分/.test(bad.text), '标注坏了不出分')

  // 作者 2026-12-04：线/卡是开放集合——未知类型不再拒收（只是没有专门判据）；
  // 但「缺时间戳」仍然要拒，因为卡的起点是校验的基准。
  const noStamp = await score.execute({
    body: measureBody,
    annotation: JSON.stringify(demoAnn({ cards: [{ kind: '功法', name: 'x', at: '车门开了' }] })),
  })
  assert.match(noStamp.text, /时间点|时间戳/, '卡缺时间点要拒收')

  const newKind = await score.execute({
    body: measureBody,
    annotation: JSON.stringify(demoAnn({ cards: [{ kind: '功法', name: 'x', states: [{ at: '车门开了', state: '功法初成' }] }] })),
  })
  assert.match(newKind.text, /功法/, '没见过的卡类型要照常进报告')
  assert.match(newKind.text, /开放集合/, '要说明这是开放集合、还没有专门判据')

  // 心理不再挂在承载物上：chan:"心理" 要指到 psych 那一栏
  const carrier = await score.execute({
    body: measureBody,
    annotation: JSON.stringify({ carriers: [{ at: '车门开了', what: '车门', chan: '心理', level: 1 }] }),
  })
  assert.match(carrier.text, /psych/, '要指到 psych 那一栏')
  assert.match(carrier.text, /五类/, '要说清心理改成了五类')
})

test('结构化 JSON：十层齐全，锚点统一，l1/l2/checks/depth 都在', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = structuredAnn({
    cards: [{ kind: '背景', name: '候车亭', at: '候车亭的灯坏了一半', note: '夜里没人' }],
    psych: [
      { kind: '侧写', at: '我数着地砖上的裂缝', dir: -1, lv: 1 },
      { kind: '侧写', at: '车门开了，她没上，我也没上', dir: -1, lv: 3 },
    ],
  })
  const { text } = await score.execute({
    title: '末班车',
    body: measureBody,
    annotation: JSON.stringify(ann),
    depth: 'full',
    maxTokens: 100000,
    tokenEstimate: 2000,
    canReadInOnePass: true,
  })
  const j = jsonOf(text)

  assert.equal(j.engine.pure, true, '引擎是纯函数，不依赖会话状态')
  assert.equal(j.input.title, '末班车')
  assert.equal(j.input.paras, 8)
  assert.equal(j.steps.length, 10)

  // 0.5.15 必带：depth / l1 / l2 / checks（含 rollup/failures）
  assert.equal(j.depth.depth, 'full')
  assert.ok(j.l1.wholeCore, 'l1 核心树')
  assert.ok(j.l2.nodes.length >= 1, 'l2 节点归属')
  assert.ok(j.verification, 'checks')
  assert.ok(j.verification.rollup, 'checks.rollup')
  assert.ok(Array.isArray(j.verification.failures), 'checks.failures')
  assert.ok(Array.isArray(j.failures))

  // 位置锚点：chapter/group/unitPlot/unitStory/whole/core/node；旧 arc/story 只在 aliases
  assert.ok(Array.isArray(j.anchors.chapters))
  for (const a of j.anchors.groups) assert.match(a.id, /^段落群\d+$/)
  for (const a of j.anchors.unitPlots) assert.match(a.id, /^u\d+$/)
  for (const a of j.anchors.unitStories) assert.match(a.id, /^us\d+$/)
  for (const a of j.anchors.nodes) assert.match(a.id, /^n\d+$/)
  assert.equal(j.anchors.aliases.arc, 'unitPlots')
  assert.equal(j.anchors.aliases.story, 'whole')
  assert.equal('arcs' in j.anchors, false, '旧 arcs 不做主字段')
  assert.equal('stories' in j.anchors, false, '旧 stories 不做主字段')

  const r = j.readings[0]
  assert.ok(r, '要有读数')
  assert.ok(Array.isArray(r.anchor.paras) && r.anchor.paras.length === 2, '读数要带段号区间')
  for (const k of ['chapter', 'group', 'unitPlot', 'unitStory', 'whole', 'core', 'node']) {
    assert.ok(r.anchor[k] == null || typeof r.anchor[k] === 'string', `${k} 要能互转`)
  }
  assert.ok(j.scores.total > 0)
})

test('demo：正文 <2 万字符，JSON 分离，旧标号清零', async () => {
  const md = readFileSync(new URL('../lib/demo-report.md', import.meta.url), 'utf8')
  const rawJson = readFileSync(new URL('../lib/demo-report.json', import.meta.url), 'utf8')
  const j = JSON.parse(rawJson)

  assert.ok(md.length < 20000, `正文要 <20000 字符，现在 ${md.length}`)
  assert.doesNotMatch(md, /```json/, '正文不内联全量 JSON')
  for (const old of ['找节点', '剧情段', '完整故事']) assert.equal(md.includes(old), false, `正文不该有「${old}」`)
  for (const old of ['g1', 'g2', 'g4', 'a3', 'n6']) assert.equal(new RegExp(`\\b${old}\\b`).test(md), false, `旧标号 ${old} 要清零`)

  assert.ok(j.depth && j.l1?.wholeCore && j.l2?.nodes?.length, 'JSON 要带 depth/l1/l2')
  assert.ok(j.checks?.length && j.verification?.rollup, 'JSON 要带 checks/rollup')
  assert.ok(Array.isArray(j.failures), 'JSON 要带 failures')
  assert.equal(j.anchors.aliases.arc, 'unitPlots')
  assert.equal(j.anchors.aliases.story, 'whole')
})

test('报告从大到细：失败/摘要在前，L1→L10 按序，JSON 在最后', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const { text } = await score.execute({
    body: measureBody,
    annotation: JSON.stringify(structuredAnn({
      psych: [{ kind: '侧写', at: '我数着地砖上的裂缝', dir: -1, lv: 1 },
        { kind: '侧写', at: '车门开了，她没上，我也没上', dir: -1, lv: 3 }],
    })),
    depth: 'full',
    maxTokens: 100000,
    tokenEstimate: 2000,
    canReadInOnePass: true,
  })
  const at = (s) => text.indexOf(s)
  assert.ok(at('## 失败与待改进') >= 0 && at('## 失败与待改进') < at('## 三行摘要'), '失败在前')
  assert.ok(at('## 三行摘要') < at('## 总分'), '摘要后才给总分')
  assert.ok(at('## 总分') < at('## 判定顺序'), '先结论后顺序')
  const order = ['## L1 全文（推出来的）', '## L2 抽线 + 炼卡', '## L3 线关联 + 卡组网', '## L4 线 × 卡（按位置）',
    '## L5 节点核验', '## L6 段落群核验', '## L7 单元剧情核验',
    '## L8 单元故事核验（含全文闭合）', '## L9 手法', '## L10 文字']
  for (let i = 0; i + 1 < order.length; i += 1) {
    assert.ok(at(order[i]) >= 0, `缺 ${order[i]}`)
    assert.ok(at(order[i]) < at(order[i + 1]), `${order[i]} 要排在 ${order[i + 1]} 前面`)
  }
  assert.ok(at('### 跨层核验总表') > at('## L5 节点核验') && at('### 跨层核验总表') < at('## L6 段落群核验'), '核验总表放在 L5 内')
  assert.ok(at('## 未测项') > at('## L10 文字'), '未测项跟在证据后面')
  assert.ok(at('## 结构化读数（JSON）') > at('## 怎么跟他说'), 'JSON 放在最后')
  assert.doesNotMatch(text, /找节点/)
})

test('间接心理的节奏：三条规则各判各的——同群三次才算超，不是同群就报', async () => {
  const score = tools().find((t) => t.name === 'lt_score')
  const ann = demoAnn({
    // 整篇算一个段落群，让三处间接心理都落在同群里。
    groups: [[1, 8]],
    psych: [
      { kind: '间接', at: '末班车还有二十分钟', word: '像是', anchor: '常识型', bg: '候车亭的灯坏了一半', res: '末班车还有二十分钟' },
      { kind: '间接', at: '我数着地砖上的裂缝', word: '就像', anchor: '常识型', bg: '有个女人抱着一只纸箱', res: '我数着地砖上的裂缝' },
      { kind: '间接', at: '她低头看了很多次表', word: '好像', anchor: '共识型', bg: '车来得很慢，灯远远地扫过来', res: '她低头看了很多次表' },
    ],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  // 作者的三条规则：间隔 ≥1 段、同群最多两次、不能借上一处当背景。
  // 这三处相隔 2 段、各用各的背景 —— 间隔和背景都合规，只有「同群第 3 次」该报。
  assert.ok(!/没留缓冲/.test(text), '隔 2 段、各用各的背景，不该报「没留缓冲」')
  assert.match(text, /同群超过两次/, '同一段落群里第三处间接心理才该报')
})

test('群级 token：一群一个，展开成段级曲线', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = demoAnn({
    groups: [[1, 4], [5, 8]],
    // 只有两个 token：一整群一个
    paras: '2+铺人 1-转无',
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)
  // 展开后每段都有值：8 段
  const atmos = j.anchors.lines.find((l) => l.name === '氛围线')
  assert.equal(atmos.points, 8, '群级 token 要展开成 8 段的曲线')
  assert.match(text, /群级/, '报告要注明标注粒度')
})

test('卡组账本：上次的 anchors.cards 可以回传，状态接着攒', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ledger = [{
    kind: '角色', name: '她',
    states: [{ para: 2, state: '站在站牌底下' }],
  }]
  const ann = demoAnn({
    ledger,
    cards: [{
      kind: '角色', name: '她',
      states: [{ at: '她低头看了很多次表', state: '在等' }],
    }],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)
  const she = j.anchors.cards.find((c) => c.name === '她')
  assert.equal(she.states.length, 2, '旧状态保留、新状态追加')
})

test('长篇/分块时 JSON 走索引模式，不再吐全量', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(demoAnn({})), blocks: '2' })
  const j = jsonOf(text)
  assert.ok(j.anchors.mode && j.anchors.mode.includes('索引'), 'blocks 模式下 JSON 要是索引模式')
  assert.ok(Array.isArray(j.anchors.counts ? [] : j.anchors.cards))
})

test('叙事：逻辑链缺一环报模糊；伏笔处的缺失算埋、回收处算收', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  // 一条链缺「果」；缺的位置附近没有伏笔 → 应报关键信息模糊
  const gap = demoAnn({
    chains: [{ cause: '候车亭的灯坏了一半', setup: '末班车还有二十分钟', middle: '她低头看了很多次表', effect: '' }],
  })
  const r1 = await score.execute({ body: measureBody, annotation: JSON.stringify(gap) })
  assert.match(r1.text, /关键信息模糊/, '缺果且无伏笔 → 报关键信息模糊')

  // 同一条链，但缺的位置登记了伏笔 → 算有意留白
  const planted = demoAnn({
    chains: [{ cause: '候车亭的灯坏了一半', setup: '末班车还有二十分钟', middle: '她低头看了很多次表', effect: '' }],
    hooks: [{ plant: '候车亭的灯坏了一半', resolve: '车门开了，她没上，我也没上', quality: 0.8, layers: 1 }],
  })
  const r2 = await score.execute({ body: measureBody, annotation: JSON.stringify(planted) })
  assert.match(r2.text, /有意留白|回收（不算缺失）/, '伏笔处的缺失不能判成模糊')
})

test('叙事：单元没有链覆盖时报跨层脱轨', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = demoAnn({
    chains: [{ cause: '候车亭的灯坏了一半', effect: '车门开了，她没上，我也没上' }],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  assert.match(text, /跨层衔接|接不进上一层/, '要有一条跨层衔接的读数')
})

test('叙事：跟核心没有连边的卡报肿块', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = demoAnn({
    chains: [{ cause: '候车亭的灯坏了一半', effect: '车门开了，她没上，我也没上' }],
    cards: [
      { kind: '角色', name: '她', states: [{ at: '有个女人抱着一只纸箱站在站牌底下', state: '站着' }, { at: '车门开了，她没上', state: '没上' }] },
      { kind: '道具', name: '纸箱', states: [{ at: '有个女人抱着一只纸箱', state: '抱着' }] },
    ],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  assert.match(text, /脱离核心|肿块/, '游离成分要报出来')
})

test('章级 token：第一次初读用，展开成段级并标明「章级（初读）」', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = demoAnn({
    chapters: [
      { from: 1, to: 4, token: '2+铺人', summary: '开头' },
      { from: 5, to: 8, token: '1-转无', summary: '收尾' },
    ],
  })
  delete ann.paras
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)
  assert.match(text, /章级（初读）/, '要标明是章级初读')
  assert.match(text, /首尾是人为切开的|跨章处会断/, '要说清章级会断')
  const atmos = j.anchors.lines.find((l) => l.name === '氛围线')
  assert.equal(atmos.points, 8, '章级 token 要展开成 8 段')
})

test('章级标注进入 L1：起始/结束/倒叙都保留', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = {
    chapters: [
      { from: 1, to: 2, token: '2+铺人', startsUnit: true },
      { from: 3, to: 4, token: '1-转无', endsUnit: true },
      { from: 5, to: 6, token: '2+蓄环', startsUnit: true },
      { from: 7, to: 8, token: '3-转无', endsUnit: true, flashback: true },
    ],
  }
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)
  assert.equal(j.l1.chapters.length, 4, 'L1 要保留 4 章')
  assert.equal(j.l1.chapterStatus, '定')
  assert.deepEqual(j.l1.chapters.map((c) => [c.from, c.to]), [[1, 2], [3, 4], [5, 6], [7, 8]])
  assert.match(text, /章 4/)
  assert.match(text, /起始/)
  assert.match(text, /结束/)
  assert.match(text, /倒叙|插叙/)
})

test('章级脚手架：章和 groups 并存时互不覆盖', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = {
    chapters: [
      { from: 1, to: 4, token: '2+铺人', startsUnit: true, endsUnit: true },
      { from: 5, to: 8, token: '2-转无', startsUnit: true, endsUnit: true },
    ],
    groups: [[1, 4], [5, 8]],
    cards: [
      { kind: '角色', name: '她', states: [
        { at: '有个女人抱着一只纸箱站在站牌底下', state: '站着' },
        { at: '车门开了，她没上', state: '没上' },
      ] },
    ],
    hooks: [{ plant: '她低头看了很多次表', resolve: '车门开了，她没上', quality: 0.8 }],
  }
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  const j = jsonOf(text)
  assert.equal(j.l1.chapters.length, 2)
  assert.deepEqual(j.anchors.groups.map((g) => g.paras), [[1, 4], [5, 8]])
  assert.equal(j.l1.groupSource, '标注（非意象）')
  assert.match(text, /章 2/)
  assert.match(text, /段落群/)
})

test('碰撞表：两条线在同一段反向时报冲突，一致时不报', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const same = demoAnn({
    lines: [
      { name: '剧情', whole: '她从等车到没上车', turns: [{ at: '车门开了，她没上', dir: -1 }] },
      { name: '心理', whole: '我一路在数地砖', turns: [{ at: '我数着地砖上的裂缝', dir: -1 }] },
    ],
  })
  const r1 = await score.execute({ body: measureBody, annotation: JSON.stringify(same) })
  assert.ok(!/碰撞表（跨维度/.test(r1.text), '同向不报碰撞')

  const clash = demoAnn({
    lines: [
      { name: '剧情', whole: '她上了那班车', turns: [{ at: '车门开了，她没上', dir: 1 }] },
      { name: '心理', whole: '我一路在数地砖', turns: [{ at: '车门开了，她没上', dir: -1 }] },
    ],
  })
  const r2 = await score.execute({ body: measureBody, annotation: JSON.stringify(clash) })
  assert.match(r2.text, /碰撞表（跨维度/, '反向要报碰撞')
  assert.match(r2.text, /两条线同段反向/, '要说清是哪种冲突')
})

test('卡组延伸链：接得上的不报，接不上的报跳变', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ok = demoAnn({
    cards: [{
      kind: '角色', name: '她',
      states: [
        { at: '有个女人抱着一只纸箱站在站牌底下', state: '抱着纸箱等车' },
        { at: '她低头看了很多次表', state: '抱着纸箱看表' },
        { at: '车门开了，她没上', state: '抱着纸箱没上车' },
      ],
    }],
  })
  const r1 = await score.execute({ body: measureBody, annotation: JSON.stringify(ok) })
  assert.match(r1.text, /卡组延伸链/, '要有延伸链读数')
  assert.ok(!/有 1 处跳变|有 2 处跳变/.test(r1.text), '接得上的不报跳变')

  const bad = demoAnn({
    cards: [{
      kind: '角色', name: '她',
      states: [
        { at: '有个女人抱着一只纸箱站在站牌底下', state: '抱着纸箱等车' },
        { at: '我数着地砖上的裂缝', state: '数地砖裂缝' },
      ],
    }],
  })
  const r2 = await score.execute({ body: measureBody, annotation: JSON.stringify(bad) })
  assert.match(r2.text, /跳变/, '接不上的要报跳变')
})

test('抒情：只报事实，三档标「待阅读体验判」，序列算首末方向与强度', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = demoAnn({
    lyric: [
      { at: '有个女人抱着一只纸箱站在站牌底下', object: '她', view: '作者自述', dir: 1, strength: 2 },
      { at: '车门开了，她没上，我也没上', object: '她', view: '作者自述', dir: 1, strength: 5 },
    ],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  assert.match(text, /手法四：抒情/, '要有抒情一节')
  assert.match(text, /待阅读体验判/, '三档要留给阅读体验')
  assert.match(text, /首末方向递进|首末方向反转/, '序列要算首末方向')
  assert.match(text, /强度 \d+→\d+/, '序列要报首末强度')
})

test('读者模拟：报情绪是否不明朗、对象是否新、段落是否偏长', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const ann = demoAnn({
    lyric: [
      { at: '有个女人抱着一只纸箱站在站牌底下', object: '纸箱', view: '读者模拟', dir: 1, strength: 2 },
    ],
  })
  const { text } = await score.execute({ body: measureBody, annotation: JSON.stringify(ann) })
  assert.match(text, /读者模拟/, '要有读者模拟的读数')
  assert.match(text, /情绪不明朗|新对象|偏长/, '要报时机/对象/长度这些事实')
})

test('衔接：串联分母用已判对数，覆盖率单独报，不再 ok/(ok+judged)', async () => {
  const score = tools().find((x) => x.name === 'lt_score')
  const body = [
    '张三丰走进客栈。',
    '张三丰坐下喝茶。',
    '张三丰起身离开。',
    '窗外下着雨。',
    '桌上的茶凉了。',
    '没有人说话。',
  ].join('\n')
  const { text } = await score.execute({ body, depth: 'light' })
  assert.match(text, /串联 2\/2 对（100% 的已判相邻段接上）/, '分母应是 judged=2，不是 ok+judged=4')
  assert.match(text, /自动判的覆盖 40% 的相邻段/, '覆盖率要单独报，不能和串联率混在一句')
  assert.doesNotMatch(text, /2\/4 对/)
})
