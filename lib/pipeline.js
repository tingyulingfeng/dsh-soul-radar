/**
 * 判定流水线：从大到细，十步。
 *
 * 作者 2026-12-01 亲手写的顺序（原话）：
 *
 *   全局——抽线——炼"卡"——锚定节点——以各个节点为中心划分段落群，
 *   接着扩大划分出一段段剧情，再扩大划分出一个个故事——
 *   段与段、句与句、句内结构——其他更多更细化的地方
 *
 * 几个容易搞错的点，这里写死：
 *
 *   · **卡不是线的一部分。** 作者 2026-12-01 补：卡是和线**同级**的另一种形态——
 *     「角色卡 / 背景卡 / 设定卡」，类似底层规则。线管「怎么变」（动态曲线），
 *     卡管「本来是什么」（静态底账）。所以抽线和炼卡是同一层的两件事，不是父子。
 *   · **段落群以节点为中心划分**，不是按词面纽带自己切。节点先锚定，群再围上去。
 *   · **剧情段、故事是「扩大」出来的**：群 → 剧情段 → 故事，一级包一级。
 *   · **故事这一级只有两种规模**（作者 2026-12-01）：50 万字以内算 1 个故事；
 *     几十上百万字、更多，才切成多个（卷 / 篇章那种大单位）。
 *   · **硬约束：上层没定，不许判下层。** 位置不明就判「该不该有内心活动」＝瞎判；
 *     线关系不明就判「视角变化够不够」＝同样瞎判。
 *
 * 唯一不押在上层后面的是最细的几层读数：段与段、句与句、句内结构、重复标点——
 * 它们是从原文直接量出来的**原料**，不是判断；上层没定时报告会写明「这些只是原料」。
 *
 * @module pipeline
 */

import { zigzag } from './atmosphere.js'
import { paraGroups, serial } from './link.js'

/** 十步：报告按这个顺序排，JSON 也按这个顺序给。 */
export const STEPS = [
  { id: 'whole', no: 1, name: '全文', covers: '核心树（章/段落群/单元剧情/单元故事/全文）· 规模 · 功能配比 · 两条系数' },
  { id: 'extract', no: 2, name: '抽线 + 炼卡', covers: '核心过程 → 节点/辐射/波动线 · 线的整体抽象 · 底账卡' },
  { id: 'network', no: 3, name: '线关联 + 卡组网', covers: '线之间的走向关系 · 卡与卡之间的边（同类、跨类）' },
  { id: 'cross', no: 4, name: '线 × 卡（按位置）', covers: '在文章的位置上，哪条线从哪张卡上穿过（天气=时间线×环境卡就是一例）' },
  { id: 'nodes', no: 5, name: '节点核验', covers: '节点是否属于所在单元剧情的变化过程' },
  { id: 'groups', no: 6, name: '段落群核验', covers: '段落群是否围绕所属单元剧情的核心' },
  { id: 'arcs', no: 7, name: '单元剧情核验', covers: '单元剧情是否围绕所属单元故事的核心' },
  { id: 'stories', no: 8, name: '单元故事核验（含全文闭合）', covers: '单元故事是否围绕全文核心、全文是否闭合' },
  { id: 'devices', no: 9, name: '手法', covers: '心理五类 · 节点三手段（挂在该单元剧情的节点上判）' },
  { id: 'text', no: 10, name: '文字', covers: '段与段 · 句与句 · 句内结构 · 重复标点' },
]

export const BIG_DROP = 4
/** 故事这一级的规模分界：50 万字。作者 2026-12-01 定的。 */
export const STORY_CHARS = 500000
const MIN_ARC_PARAS = 2
const MAX_ARCS = 12
/** 节点只判 |方向×强度| 到这个数的段落；再小的起伏不值得用手段。 */
export const NODE_MIN = 2
/** 起伏差 ≥ 这个数才算「两条线幅度不同步」。 */
const AMP_GAP = 2
/** 心理手法离节点中心超过这么多段，就算「不在节点上」。 */
const NODE_REACH = 2

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0)
const last = (xs) => xs[xs.length - 1]
const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '—')

/** 读者情绪的高度序列：方向 × 强度。段号只在这里出现一次，之后一律用曲线位置。 */
export function sequence(p1Rows) {
  return (p1Rows ?? [])
    .filter((r) => r && Number.isFinite(Number(r.para)))
    .map((r) => ({
      para: Number(r.para),
      v: Number(r.direction ?? 0) * Number(r.strength ?? 0),
      fn: r.function ?? '',
    }))
    .sort((a, b) => a.para - b.para)
}

/**
 * 曲线特征词（作者 2026-11-27 定的那七个）。
 *
 * 一个数都不单独下结论：坡度陡不等于不好（落差是资源），平台长也不等于不好
 * （留白和换气都需要平台）。这里只把形状说清楚，好坏由 DSH 判。
 */
export function curveFeatures(seq) {
  const d = []
  for (let i = 0; i + 1 < seq.length; i += 1) {
    d.push({ from: seq[i].para, to: seq[i + 1].para, d: seq[i + 1].v - seq[i].v, span: seq[i + 1].para - seq[i].para })
  }
  const abs = d.map((x) => Math.abs(x.d))
  const drift = seq.length ? last(seq).v - seq[0].v : 0
  const rise = d.filter((x) => x.d > 0).reduce((a, x) => a + x.d, 0)
  const fall = d.filter((x) => x.d < 0).reduce((a, x) => a - x.d, 0)
  const nz = d.filter((x) => x.d !== 0)
  const mono = nz.length && drift !== 0
    ? nz.filter((x) => sign(x.d) === sign(drift)).length / nz.length
    : null

  // 平台：最长的一串「一次都没动」的相邻段。它是换气，也可能是拖沓——由 DSH 判。
  let plateau = 0
  let plateauAt = null
  let run = 0
  for (const x of d) {
    if (x.d === 0) {
      run += 1
      if (run > plateau) { plateau = run; plateauAt = x.from }
    } else run = 0
  }

  // 缺口：一次落 ≥4 级、只跨一段，而且落点没有承接功能——读者从上面直接掉下去。
  const gaps = d
    .filter((x) => x.d <= -BIG_DROP && x.span <= 1)
    .map((x) => ({ ...x, fn: seq.find((r) => r.para === x.to)?.fn ?? '' }))
    .sort((a, b) => a.d - b.d)
  const gap = gaps[0] ?? null

  const steep = d.length ? d.reduce((a, x) => (Math.abs(x.d) > Math.abs(a.d) ? x : a), d[0]) : null
  const extremes = zigzag(seq.map((r) => r.v), 2).map(([i, v, kind]) => ({
    para: seq[i]?.para ?? null,
    v,
    kind,
  }))

  return {
    n: seq.length,
    slope: abs.length ? mean(abs) : 0,
    steep: steep && Math.abs(steep.d) >= 2 ? steep : null,
    drift,
    rise,
    fall,
    mono,
    plateau,
    plateauAt,
    gaps,
    gap,
    extremes,
    peaks: extremes.filter((x) => x.kind === '峰'),
    valleys: extremes.filter((x) => x.kind === '谷'),
  }
}

// ─────────────────────────────────────────────────────────────
// ② 抽线
// ─────────────────────────────────────────────────────────────

/** 把一条线段（稀疏点）按段号补成「每段一个值」，中间线性插值——两条线才能对齐比较。 */
function align(paras, points) {
  const byPara = new Map(points.map((p) => [p.para, p.v]))
  const out = []
  for (const para of paras) {
    if (byPara.has(para)) { out.push(byPara.get(para)); continue }
    const before = points.filter((p) => p.para < para).pop()
    const after = points.find((p) => p.para > para)
    if (!before || !after) out.push(before ? before.v : after ? after.v : 0)
    else {
      const t = (para - before.para) / (after.para - before.para)
      out.push(before.v + (after.v - before.v) * t)
    }
  }
  return out
}

/**
 * 两条线在 [from,to] 里的关系：同起同伏 / 此起彼伏 / 平走，以及幅度跟没跟上。
 *
 * 两条线都按段补齐后再比（作者：线不是静态的、一直在波动）——只在标注点上比，
 * 稀疏的线会被看成「平走」，那其实是标注没跟上，不是线没动。
 */
export function relateIn(range, atmosSeq, psychDense) {
  const inner = atmosSeq.filter((r) => r.para >= range[0] && r.para <= range[1])
  const inside = (psychDense ?? []).filter((p) => p.para >= range[0] && p.para <= range[1])
  if (inner.length < 2 || inside.length < 2) {
    return {
      relation: '单线',
      why: inside.length
        ? `这一段里只有 ${inside.length} 段有心理值，读不出走向`
        : '这一段没有心理线，读不出两条线的走向',
      atmos: null,
      psych: null,
      amplitude: null,
      amplitudeShort: null,
    }
  }
  const aFrom = inner[0].v
  const aTo = last(inner).v
  const pFrom = inside[0].v
  const pTo = last(inside).v
  const a = { from: aFrom, to: aTo, delta: aTo - aFrom, swing: inner.slice(1).reduce((x, r, i) => x + Math.abs(r.v - inner[i].v), 0) }
  const p = { from: pFrom, to: pTo, delta: pTo - pFrom, swing: inside.slice(1).reduce((x, r, i) => x + Math.abs(r.v - inside[i].v), 0), n: inside.length }

  let relation
  // 线是「整体抽离」出来的：它的方向就是它在这一点上的值（阶梯），不是窗口里的净变化。
  // 所以这里比的是**这一刻两条线各自朝哪**——用净值会把「没拐弯」误判成「平走」。
  const mid = Math.round((range[0] + range[1]) / 2)
  const dirAt = (arr) => {
    const hit = arr.find((x) => Number(x.para) === mid) ?? arr.filter((x) => Number(x.para) <= mid).pop() ?? arr[0]
    return sign(Number(hit?.v ?? 0))
  }
  const aDir = dirAt(inner)
  const pDir = dirAt(inside)
  if (!aDir || !pDir) relation = '平走'
  else if (aDir === pDir) relation = '同起同伏'
  else relation = '此起彼伏'

  const ampGap = Math.abs(p.swing - a.swing)
  let amplitude = '幅度贴合'
  let amplitudeShort = '贴合'
  if (ampGap >= AMP_GAP) {
    if (p.swing > a.swing) {
      amplitude = '心理的波动比剧情大，剧情没跟上（氛围铺垫不足 / 落差不够 / 缺递进）'
      amplitudeShort = '心理偏大，剧情没跟上'
    } else {
      amplitude = '剧情的波动比心理大，心理没跟上（角色反应不够）'
      amplitudeShort = '剧情偏大，心理没跟上'
    }
  }
  return { relation, why: null, atmos: a, psych: p, amplitude, amplitudeShort, ampGap }
}

/**
 * 抽线：**从整体抽离**，不是按阅读顺序把线堆出来。
 *
 * 作者 2026-12-01 的纠正（原话）：「线不是堆出来的，而是从文章整体中抽离出来的，
 * 你不能按照人类阅读的顺序和经验来读文章，具体的事件和逻辑链这些细的部分只是用来
 * 校准波动方向的点。」
 *
 * 所以这里的做法是：
 *
 *   ① 每条线先要一个**整体抽象**（`lines` 标注里的 `whole` + `turns`）：这条线是什么、
 *      整体往哪走、哪几处转向。这是「从整体抽离」的那一步，工具不替读者猜。
 *   ② 再看**校准点**：段落标注、心理点、事件卡、逻辑链、暗线交集——它们只用来校准
 *      方向（合 / 不合），**不拿来拼线**。不合的地方是「写得和整体走向拧着」，报出来。
 *   ③ 没有整体抽象的线，老实报未测：工具不会按段一路扫过去拼一条线出来。
 *
 * 氛围线是唯一例外：段落标注本身就是一张**整体图**（每段一格、一起看形状），
 * 它天生是整篇的，不是顺序扫出来的。
 */
export function extractLines({
  declared = [], seq, psychCurve, themeDecl, foreshadowingRows, logicRows,
  bodyRowsForLink, relationCards, imageCards,
}) {
  const feats = curveFeatures(seq)
  const paras = seq.map((r) => r.para)
  const paraCount = paras.length || 0
  const byPara = new Map(seq.map((r) => [r.para, r.v]))
  const densify = (points) => (points.length && paras.length
    ? align(paras, points).map((v, i) => ({ para: paras[i], v }))
    : [])

  // ── 氛围线：唯一一条可以直接从「整体图」读出来的线 ──
  const lines = [{
    id: 'line-atmos',
    name: '氛围线',
    kind: '曲线',
    source: '段落标注（每段一格的整体图）——它本身是整篇的形状，不是顺序扫出来的',
    abstraction: null,
    points: seq,
    pointsDense: seq,
    features: feats,
    status: seq.length >= 4 ? '定' : '未测',
    why: seq.length >= 4 ? null : `只有 ${seq.length} 段标注，连不成曲线`,
    calibration: null,
    note: '氛围线管读者情绪在哪；剧情线管事情推进到哪——两条，不能合成一条读。',
  }]

  // ── 校准点：每条线各有一批「只用来校准方向」的细部 ──
  const events = (declared.eventCards ?? [])
  void events
  const chains = logicRows ?? []
  const hooks = foreshadowingRows ?? []
  const themeHits = (themeDecl?.intersections ?? []).map((h) => Number(h.para)).filter(Number.isFinite)
  const psychPts = psychCurve ?? []
  const profilePts = psychPts.filter((p) => p.fromProfile)
  const fineFor = {
    剧情: [
      ...chains.map((ch) => ({ para: Number(ch.effect?.paras?.[0] ?? 0), why: '逻辑链的果' })).filter((x) => x.para),
    ],
    心理: psychPts.map((p) => ({ para: p.para, why: '心理点' })),
    角色: profilePts.map((p) => ({ para: p.para, why: '侧写点' })),
    逻辑: chains.map((ch) => ({ para: Number(ch.effect?.paras?.[0] ?? 0), why: '逻辑链的果' })).filter((x) => x.para),
    暗线: themeHits.map((para) => ({ para, why: '暗线交集点' })),
    时间: [],
    氛围: seq.map((r) => ({ para: r.para, why: '段落标注' })),
  }

  /** 一条线的整体抽象 → 阶梯曲线；此时的方向是**整体说的**，不是逐段数出来的。 */
  const ladderOf = (turns) => {
    if (!paraCount) return []
    const stops = [
      { para: 1, dir: turns[0]?.dir ?? 0, note: '起点' },
      ...turns.map((t) => ({ para: t.para, dir: t.dir, note: t.note ?? '转向' })),
      { para: paraCount, dir: turns.length ? turns[turns.length - 1].dir : 0, note: '终点' },
    ].sort((a, b) => a.para - b.para)
    const out = []
    let k = 0
    for (let p = 1; p <= paraCount; p += 1) {
      while (k + 1 < stops.length && stops[k + 1].para <= p) k += 1
      out.push({ para: p, v: stops[k].dir, phase: stops[k].note, atTurn: stops[k].para })
    }
    return out
  }

  /** 校准：整体说的方向 vs 细部点在这一段的方向——只报合不合，不改线。 */
  const calibrate = (dense, fine) => {
    if (!dense.length || !fine.length) return { points: fine.length, agree: 0, oppose: 0, flat: 0, mismatches: [], measured: false }
    let agree = 0
    let oppose = 0
    let flat = 0
    const mismatches = []
    for (const f of fine) {
      const want = dense[f.para - 1]?.v ?? 0
      if (!want) { flat += 1; continue }
      const got = sign(byPara.get(f.para) ?? 0)
      if (!got) { flat += 1; continue }
      if (got === sign(want)) agree += 1
      else {
        oppose += 1
        if (mismatches.length < 6) mismatches.push({ para: f.para, why: f.why, want: sign(want), got })
      }
    }
    return { points: fine.length, agree, oppose, flat, mismatches, measured: true }
  }

  // ── 按声明抽线 ──
  const declaredByName = new Map((declared.lines ?? []).map((l) => [l.name, l]))
  const order = ['剧情', '心理', '角色', '暗线', '逻辑', '时间']
  for (const name of order) {
    const d = declaredByName.get(name)
    const id = name === '剧情' ? 'line-plot' : name === '暗线' ? 'line-theme' : `line-${name === '心理' ? 'psych' : name === '角色' ? 'role' : name === '逻辑' ? 'logic' : 'time'}`
    if (!d) {
      lines.push({
        id, name: name === '剧情' ? '剧情线·明线' : name === '暗线' ? '剧情线·暗线' : `${name}线`,
        kind: '曲线', source: '—', abstraction: null,
        points: [], pointsDense: [], features: null,
        status: '未测',
        why: `没有整体抽象：线要从全文抽离，工具不按阅读顺序拼——请先在 lines 里给它一句「整条线怎么走」`,
        calibration: null,
        note: null,
      })
      continue
    }
    const dense = ladderOf(d.turns ?? [])
    const fine = fineFor[name] ?? []
    lines.push({
      id,
      name: name === '剧情' ? '剧情线·明线' : name === '暗线' ? '剧情线·暗线' : `${name}线`,
      kind: '曲线',
      source: `lines 里的整体抽象${d.turns?.length ? ` + ${d.turns.length} 个转向点` : ''}`,
      abstraction: { whole: d.whole, note: d.note ?? '', turns: d.turns ?? [] },
      points: (d.turns ?? []).map((t) => ({ para: t.para, v: t.dir })),
      pointsDense: dense,
      features: dense.length >= 2 ? curveFeatures(dense) : null,
      status: '定',
      why: null,
      calibration: calibrate(dense, fine),
      note: d.note ?? null,
    })
  }

  // 作者 2026-12-04：线是**开放集合**，要不断添加补充。
  // 认不出的线照常登记、照常进报告——只是没有专门判据，标一句「还不认识这条线」，不拒收。
  const knownOrder = new Set(order)
  for (const d of declared.lines ?? []) {
    if (knownOrder.has(d.name)) continue
    const dense = ladderOf(d.turns ?? [])
    lines.push({
      id: `line-x${lines.length}`,
      name: d.known === false ? `${d.name}（还不认识这条线）` : d.name,
      kind: '曲线',
      source: 'lines 里的整体抽象',
      abstraction: { whole: d.whole, note: d.note ?? '', turns: d.turns ?? [] },
      points: (d.turns ?? []).map((t) => ({ para: t.para, v: t.dir })),
      pointsDense: dense,
      features: dense.length >= 2 ? curveFeatures(dense) : null,
      status: '定',
      why: null,
      calibration: null,
      note: d.known === false
        ? '这条线是后来加的：工具还没有它的专门判据，先照常登记。'
        : (d.note ?? null),
    })
  }

  // ── 暗线的老规矩还留着：声明了暗线，但交集点只覆盖一小截，就点一句 ──
  const anXian = lines.find((l) => l.id === 'line-theme')
  if (anXian.status === '定' && themeHits.length) {
    const from = Math.min(...themeHits)
    const to = Math.max(...themeHits)
    anXian.coverage = Math.round(((to - from + 1) / (paraCount || 1)) * 100) / 100
    if (anXian.coverage < 0.6) {
      anXian.note = `暗线的交集点只覆盖段 ${from}–${to}（全文 ${Math.round(anXian.coverage * 100)}%）——` +
        '按作者的口径，不贯穿全文的只能算伏笔，不是暗线。'
    }
  }

  // ── 伏笔：不是线，按长短留给故事 / 剧情段 / 段落群那一层 ──
  const fubi = hooks.map((h) => {
    const from = Number(h.plant)
    const to = Number(h.resolve)
    const len = to - from + 1
    const cov = Math.round((len / (paraCount || 1)) * 100) / 100
    return { from, to, len, coverage: cov, level: cov >= 0.6 ? '其实是暗线（贯穿全文）' : `跨度 ${len} 段（覆盖 ${Math.round(cov * 100)}%）` }
  })

  // ── 线之间的关系（只算双方都有整体抽象的）──
  const relations = []
  const got = (id) => lines.find((l) => l.id === id)
  const pair = (a, b) => {
    if (!a || !b || a.status !== '定' || b.status !== '定') return null
    let same = 0
    let anti = 0
    let flat = 0
    for (let i = 0; i + 1 < a.pointsDense.length; i += 1) {
      const da = a.pointsDense[i + 1].v - a.pointsDense[i].v
      const db = b.pointsDense[i + 1].v - b.pointsDense[i].v
      if (sign(da) === 0 || sign(db) === 0) flat += 1
      else if (sign(da) === sign(db)) same += 1
      else anti += 1
    }
    return { same, anti, flat }
  }
  const pp = pair(got('line-plot'), got('line-atmos'))
  if (pp) {
    relations.push({
      pair: ['剧情线·明线', '氛围线'],
      ...pp,
      note: `逐段比：同向 ${pp.same} 处、反向 ${pp.anti} 处、有一条没动 ${pp.flat} 处。` +
        '错开的地方，就是「剧情在推进、读者情绪没跟上」——或反过来。',
    })
  }
  const ap = pair(got('line-atmos'), got('line-psych'))
  if (ap) {
    relations.push({
      pair: ['氛围线', '心理线'],
      ...ap,
      note: `逐段比：同向 ${ap.same} 处、反向 ${ap.anti} 处、有一条没动 ${ap.flat} 处。` +
        (ap.same > 0 && ap.anti === 0 ? '**从头到尾同向**——转折前一路顺风、高潮一路平滑，都是这条曲线的典型症状。' : ''),
    })
  }

  return { lines, relations, feats, fubi, hooks, relationCards, imageCards, bodyRowsForLink }
}

// ─────────────────────────────────────────────────────────────
// ③ 炼卡（底账）
// ─────────────────────────────────────────────────────────────

/**
 * 炼卡：把角色 / 背景 / 设定这类**底账**收成卡。
 *
 * 作者 2026-12-01 的两条口径：
 *   · 卡不是线的一部分（线管怎么变，卡管本来是什么）；
 *   · **卡也不是静态的**——卡要随时填补。所以一张卡是一条**时间线**：
 *     第一次交代是起点，之后一次次的 `fills` 是它被补上的过程。
 *
 * 卡的作用是**拿来对**：锚定节点时看这一处之前，这张卡被补过几次；一直没补过的卡，
 * 后面再怎么用都像凭空冒出来的。
 */
export function buildCards(cardRows = [], paraCount = 0) {
  const cards = (cardRows ?? []).map((c, i) => {
    // 卡 = **一套带时间戳的卡组**（作者 2026-12-01）：同一个东西在时间线各点的状态。
    // entries 保留旧字段名（下游读数在用），但每个 entry 现在带的是「那一刻的状态」。
    const entries = (c.states ?? [])
      .map((st) => ({ para: st.para, note: st.state ?? st.note ?? '', quote: st.quote ?? '' }))
      .sort((a, b) => a.para - b.para)
    const first = entries[0]
    const lastEntry = entries[entries.length - 1]
    // 状态变了没有：相邻两个时间点的状态描述不一样，就是一次变化。
    const changes = []
    for (let k = 1; k < entries.length; k += 1) {
      if (String(entries[k].note) !== String(entries[k - 1].note)) {
        changes.push({ from: entries[k - 1], to: entries[k] })
      }
    }
    return {
      id: `${c.kind === '角色' ? 'r' : c.kind === '世界背景' ? 'w' : c.kind === '背景' ? 'b' : c.kind === '设定' ? 's' : c.kind === '事件' ? 'e' : c.kind === '伏笔' ? 'f' : c.kind === '关系' ? 'x' : c.kind === '道具' ? 'o' : 'i'}${i + 1}`,
      kind: c.kind,
      known: c.known !== false,
      name: c.name,
      entries,
      establishedAt: first?.para ?? null,
      lastFillAt: lastEntry?.para ?? null,
      fills: Math.max(0, entries.length - 1),
      span: entries.length ? lastEntry.para - first.para : 0,
      toEnd: entries.length && paraCount ? Math.max(0, paraCount - lastEntry.para) : 0,
      changes,
      note: c.note ?? '',
      links: c.links ?? [],
      breaks: c.breaks ?? [],
    }
  })
  const byKind = {}
  for (const c of cards) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1
  return { cards, byKind }
}

// ─────────────────────────────────────────────────────────────
// ④ 锚定节点
// ─────────────────────────────────────────────────────────────

/** 节点：峰、谷、断点、转折。作者 2026-11-17 的口径——速度和幅度变掉的地方才算节点。 */
function anchorNodes({ seq, feats }) {
  const out = []
  for (const p of feats.peaks) {
    if (p.para != null && Math.abs(p.v) >= NODE_MIN) out.push({ kind: '峰', para: p.para, v: p.v })
  }
  for (const v of feats.valleys) {
    if (v.para != null && Math.abs(v.v) >= NODE_MIN) out.push({ kind: '谷', para: v.para, v: v.v })
  }
  // 断点：一步掉下去、落点没有承接功能。它常常正好落在某个谷上——那就只记「这一处还是断点」，
  // 不再多报一个节点（同一个段落既是谷又是断点，报两遍只会让人以为有两处问题）。
  for (const g of feats.gaps ?? []) {
    const same = out.find((x) => x.para === g.to)
    if (same) same.break = g.d
    else out.push({ kind: '断点', para: g.to, v: seq.find((r) => r.para === g.to)?.v ?? 0, drop: g.d, break: g.d })
  }
  // 转折：标了「转折」而且确实带来大落差的段，也是节点（剧情拐弯处）。
  for (let i = 0; i + 1 < seq.length; i += 1) {
    const a = seq[i]
    const b = seq[i + 1]
    if (Math.abs(b.v - a.v) < BIG_DROP) continue
    if (!['转折', '释放', '回收'].includes(b.fn)) continue
    if (!out.some((x) => x.para === b.para)) out.push({ kind: '转折', para: b.para, v: b.v, drop: b.v - a.v })
  }
  return out
    .filter((x, i, arr) => arr.findIndex((y) => y.kind === x.kind && y.para === x.para) === i)
    .sort((a, b) => a.para - b.para)
}

/**
 * 节点窗口：以节点为中心，前后各半个间隔——段落群就按这个切（作者：以节点为中心划分段落群）。
 *
 * 有这么多节点就切成这么多群，不按词面纽带自己切。标注者给了 groups 时用标注的（人判优先），
 * 但仍把节点对应到群里。
 */
/**
 * 节点有多重：作者 2026-12-03——「越是重要的节点所包含的核心越重要，所能辐射的范围也越广」。
 * 重要度由三样加起来：幅度、落差（断点/转折）、是不是线自己承认的转向点。
 */
function nodeWeight(n) {
  return 1
    + Math.min(3, Math.abs(n.v ?? 0) / 2)
    + Math.min(2, Math.abs(n.drop ?? n.break ?? 0) / 3)
    + (n.turnOf ? 1 : 0)
}

function windowsFrom(nodes, paraCount) {
  const w = nodes.map(nodeWeight)
  const out = []
  let from = 1
  for (let i = 0; i < nodes.length; i += 1) {
    const c = nodes[i].para
    const next = i + 1 < nodes.length ? nodes[i + 1].para : paraCount + 1
    if (i + 1 >= nodes.length) {
      out.push({ center: c, from, to: paraCount, weight: w[i] })
      break
    }
    // 权重分界：重的节点往两边多吃一段，轻的少吃——这就是「辐射范围」。
    const share = w[i] / (w[i] + w[i + 1])
    const to = Math.max(c, Math.min(next - 1, Math.round(c + (next - c) * share)))
    out.push({ center: c, from, to, weight: w[i] })
    from = to + 1
  }
  return out
}

// ─────────────────────────────────────────────────────────────
// 入口
// ─────────────────────────────────────────────────────────────

/**
 * 跑十步，返回每一步的状态、位置锚点、读数。
 *
 * 第 4 步之后的手法读数（心理五类、三手段）由调用方（score.js）挂到 nodes 上——
 * 因为它们要**先知道节点**才判得准。
 *
 * @param {object} ctx
 * @param {{para:number,text:string}[]} ctx.bodyRows
 * @param {object[]} ctx.p1Rows
 * @param {number[][]} [ctx.groupDecl]
 * @param {object[]} [ctx.psychRows]   心理点名（带 dir/lv 的才算曲线点）
 * @param {object[]} [ctx.cardRows]    底账卡
 * @param {object[]} [ctx.deviceRows]
 * @param {object} [ctx.res] [ctx.exp]
 * @param {object} [ctx.modules]       段/句/句内三层要用的模块读数（link / language）
 */
export function runPipeline({
  bodyRows = [], p1Rows = [], groupDecl = [], psychRows = [], cardRows = [], deviceRows = [],
  foreshadowingRows = [], logicRows = [],
  res = null, exp = null, modules = {},
} = {}) {
  const seq = sequence(p1Rows)
  const chars = (bodyRows ?? []).reduce((a, b) => a + String(b.text ?? '').length, 0)
  const paraCount = bodyRows.length

  // 心理曲线：有 dir/lv 的点才算；侧写点另记一份（角色线的骨架）。
  const psychCurve = (psychRows ?? [])
    .filter((r) => r && Number.isFinite(Number(r.para)) && Number.isFinite(Number(r.dir)))
    .map((r) => ({ para: Number(r.para), v: Number(r.dir) * Number(r.lv ?? 1), fromProfile: r.kind === '侧写' }))
    .sort((a, b) => a.para - b.para)

  const feats = curveFeatures(seq)
  // 全局这一步只要求「有正文」——整篇的规模与形态，从正文本身就看得出来；
  // 曲线读不读得出来（有没有段落标注）是这一层内部的分项，不把整层拖成未定。
  const wholeWhy = bodyRows.length ? null : '没有正文，什么都读不出来'
  const curveWhy = !seq.length
    ? '没有段落标注（每段的功能和方向），曲线形状读不出来'
    : seq.length < 4
      ? `只有 ${seq.length} 段标注，连不成曲线`
      : null

  // ── ① 全局 ──
  const whole = {
    id: 'whole',
    name: '全局',
    status: wholeWhy ? '未定' : '定',
    why: wholeWhy,
    scale: { paras: paraCount, chars, annotated: seq.length },
    curve: feats,
    distribution: (() => {
      const cnt = {}
      for (const r of seq) if (r.fn) cnt[r.fn] = (cnt[r.fn] ?? 0) + 1
      return Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([fn, n]) => ({ fn, n }))
    })(),
    coefficients: {
      resonance: res ? { C: res.C, measured: res.measured !== false, note: res.measured === false ? res.why : null } : null,
      experience: exp ? { R: exp.R, n: exp.n, chars: exp.chars, avg: exp.avg, longest: exp.longest } : null,
    },
    curveStatus: curveWhy ? '未测' : '定',
    curveWhy,
    notes: wholeWhy ? [wholeWhy] : [],
  }
  if (wholeWhy) whole.notes.push(wholeWhy)
  else if (curveWhy) whole.notes.push(`曲线这一项没测：${curveWhy}。全局的规模还是知道的。`)
  else {
    whole.notes.push(
      `曲线：${seq.length} 段标注，平均坡度 ${fmt(feats.slope, 2)} 级/段` +
      `${feats.steep ? `，最陡的一处在段 ${feats.steep.from}→${feats.steep.to}（${feats.steep.d > 0 ? '+' : ''}${feats.steep.d} 级）` : ''}；` +
      `净累积 ${feats.drift > 0 ? '+' : ''}${fmt(feats.drift)} 级（上行累积 ${fmt(feats.rise)}、下行累积 ${fmt(feats.fall)}）。`,
    )
    if (feats.mono != null) whole.notes.push(`单调性 ${Math.round(feats.mono * 100)}%——同方向的段占多数时，读者会觉得「一路走到底」。`)
    if (feats.plateau >= 3) whole.notes.push(`最长平台 ${feats.plateau} 段（从段 ${feats.plateauAt} 起）——平台是换气，也可能是拖沓。`)
    if (feats.gaps?.length) {
      whole.notes.push(`缺口 ${feats.gaps.length} 处，最大的一处在段 ${feats.gap.to}：一步掉 ${Math.abs(feats.gap.d)} 级，落点是「${feats.gap.fn || '未标功能'}」。`)
    }
    whole.notes.push(`峰 ${feats.peaks.length} 个、谷 ${feats.valleys.length} 个。`)
  }

  // ── ② 抽线 ──
  // 卡先算出来：卡和线同级（作者 2026-12-01）。剧情线的明线要用**事件卡**，
  // 所以先炼卡再抽线；**但报告里仍按 抽线 → 炼卡 摆**（那是读的顺序）。
  const cardSet = buildCards(cardRows, paraCount)
  const relationCards = cardSet.cards.filter((c) => c.kind === '关系')
  const imageCards = cardSet.cards.filter((c) => c.kind === '意象')
  const envCards = cardSet.cards.filter((c) => c.kind === '环境')
  const eventCards = cardSet.cards.filter((c) => c.kind === '事件')
  const linesR = whole.status === '定'
    ? extractLines({
      // 线的**整体抽象**来自 `lines` 标注（从全文抽离）；细部的段落标注 / 心理点 / 事件卡 /
      // 逻辑链只作校准点——不拿来拼线（作者 2026-12-01）。
      declared: { lines: modules.linesDecl ?? [], eventCards },
      seq, psychCurve, themeDecl: modules.themeDecl ?? null,
      foreshadowingRows, logicRows,
      bodyRowsForLink: bodyRows,
      relationCards, imageCards, eventCards,
    })
    : { lines: [], relations: [], feats, fubi: [], demoted: [], longAnXian: [] }
  const lines = {
    id: 'lines',
    name: '抽线',
    // 抽线定不定，看有没有一条线真的「从整体抽离」出来：氛围线（整体图）或声明的整体抽象。
    status: linesR.lines?.some((l) => l.status === '定') ? '定' : (whole.status === '定' ? '未测' : '未定'),
    why: whole.status !== '定'
      ? '上层未定：L1 全文核心树还没读出来'
      : linesR.lines?.some((l) => l.status === '定')
        ? null
        : '一条线都没抽出来：需要先给整体抽象（lines）。工具不按阅读顺序拼线。',
    list: linesR.lines,
    relations: linesR.relations,
    notes: linesR.lines.length
      ? linesR.lines.map((l) => `${l.name}：${l.status === '定' ? '已抽出' : l.status === '未建' ? `未建（${l.why}）` : `未测（${l.why}）`}`)
      : [],
    // 不是线的几样（作者点名）：伏笔按长短留给下面的层级读。
    notLines: [
      '衔接 → L10 文字（段与段）',
      '笑点 → 局部手法，不是线',
      '意象 → 卡（意象卡）',
      '关系 / 互动网络 → 卡（关系卡）',
      '环境 → 卡（环境卡，全文并不连贯）',
      '伏笔 → 有长有短，不是贯穿全文的线，见第 5~7 步',
      '对话 → 角色心理状态的表达，不是线',
    ],
  }

  // ── ③ 炼卡 ──
  // 卡不是静态的（作者 2026-12-01）：一张卡是「第一次交代 + 之后一次次补」的时间线。
  // 所以这里除了列卡，还要读两件跟时间有关的事：补得够不够、是不是一股脑塞的。
  const cardReadings = []
  // 线的转向点（用来对「卡组的状态变化」：卡组由时间线串联，并与线产生联系）
  const lineTurns = []
  for (const l of linesR.lines ?? []) {
    for (const tn of l.abstraction?.turns ?? []) lineTurns.push({ para: tn.para, line: l.name })
  }
  for (const c of cardSet.cards) {
    const entries = c.entries
    const changed = c.changes.length
    const statesText = entries.map((e) => `段 ${e.para}${e.note ? `「${e.note}」` : ''}`).join(' → ')
    // 每一次状态变化，有没有哪条线也在同一处拐弯——这就是「卡组与线产生联系」。
    const aligned = c.changes.map((ch) => {
      // 精确命中才算「踩在转向点上」；只差 1 段的另记 near，不能混说成同一处。
      const exact = lineTurns.find((t) => t.para === ch.to.para)
      const near = exact ? null : lineTurns.find((t) => Math.abs(t.para - ch.to.para) === 1)
      return { at: ch.to.para, from: ch.from.note, to: ch.to.note, line: (exact ?? near)?.line ?? null, near: !exact && !!near }
    })
    const dangling = aligned.filter((a) => !a.line)
    let level
    if (!changed) level = entries.length === 1 ? '只有一个状态' : '状态没变'
    else level = `${changed} 次状态变化`
    cardReadings.push({
      step: 'extract',
      id: `card-${c.id}`,
      name: `卡组·${c.kind}`,
      anchor: { paras: [c.establishedAt, c.lastFillAt].filter(Number.isFinite), para: c.establishedAt },
      value: {
        id: c.id, kind: c.kind, name: c.name,
        states: entries.map((e) => ({ para: e.para, state: e.note })),
        changes: aligned,
        span: c.span, toEnd: c.toEnd,
      },
      level,
      note: `卡组「${c.name}」：${statesText}。` +
        (changed
          ? `**${changed} 次状态变化**：` +
            (aligned.map((a) => `段 ${a.at} 从「${a.from || '—'}」变成「${a.to || '—'}」${a.near ? '（相邻段有转向，差 1 段）' : ''}`).join('；')) +
            (dangling.length
              ? `——其中 ${dangling.length} 次没有对应的线在动（段 ${dangling.map((d) => d.at).join('、')}），读者会觉得这变化来得没头没尾。`
              : '——每一次都踩在线的转向点上，转得有理。')
          : '整篇只有这一个状态——卡组没有变化，也谈不上成长或翻转。'),
      basis: c.known === false
        ? '作者 2026-12-04：卡是开放集合——这类卡是后来加的，工具还没有专门判据，先照常登记'
        : '作者 2026-12-01：卡是一套带时间戳的卡组，由时间线串联，并与其他线产生联系',
    })
  }
  // ── 卡这边的两样「网络 / 相交」，都是卡推出来的读数 ──
  // 关系 / 互动网络属于「卡」（作者 2026-12-01 点过名）：一张关系卡就是一条边。
  if (relationCards.length) {
    const changes = relationCards.map((c) => c.fills)
    const totalChanges = changes.reduce((a, b) => a + b, 0)
    cardReadings.push({
      step: 'network',
      id: 'card-network',
      name: '卡·关系网',
      anchor: { paras: [Math.min(...relationCards.map((c) => c.establishedAt)), Math.max(...relationCards.map((c) => c.lastFillAt))], para: relationCards[0].establishedAt },
      value: { edges: relationCards.map((c) => ({ id: c.id, name: c.name, at: c.establishedAt, changes: c.fills })), totalChanges },
      level: totalChanges ? '关系在变' : '关系没变',
      note: `${relationCards.length} 条关系边，一共补了 ${totalChanges} 次` +
        (totalChanges ? '——关系是在变的，变化点就是这几次补充。' : '——关系一直没动；如果剧情里它本该变，那就是没写出来。'),
      basis: '作者 2026-12-01：关系 / 互动网络属于「卡」这边',
    })
  } else {
    cardReadings.push({
      step: 'network',
      id: 'card-network',
      name: '卡·关系网',
      anchor: { paras: [], para: null },
      value: null,
      level: '没有关系卡',
      note: '关系 / 互动网络属于「卡」这边，要标关系卡（`kind:"关系"`）才有边；' +
        '它的 fills 就是关系的变迁。在那之前工具读不出来——你可以自己看：出场的人之间，关系有没有变，变化有没有写在明面上。',
      basis: '作者 2026-12-01：关系 / 互动网络属于「卡」这边',
    })
  }

  // 意象卡：反复出现的意象（不是线）。
  if (imageCards.length) {
    cardReadings.push({
      step: 'extract',
      id: 'card-image',
      name: '卡·意象',
      anchor: { paras: imageCards.flatMap((c) => c.entries.map((e) => e.para)), para: imageCards[0].establishedAt },
      value: { cards: imageCards.map((c) => ({ name: c.name, at: c.establishedAt, entries: c.entries.length })) },
      level: imageCards.some((c) => c.entries.length >= 2) ? '反复出现' : '只出现一次',
      note: imageCards.map((c) => `「${c.name}」出现在段 ${c.entries.map((e) => e.para).join('、')}`).join('；') +
        '。意象不是线：它出现几次、每次意思一样不一样，是卡的事。',
      basis: '作者 2026-12-01：意象不能当线看，属于卡',
    })
  }

  // ── 卡与卡之间的网络（作者 2026-12-01：同类之间、跨类之间都要连）──
  const cardNames = new Set(cardSet.cards.map((c) => c.name))
  const edges = []
  for (const c of cardSet.cards) {
    for (const k of c.links ?? []) {
      edges.push({ from: c.name, fromKind: c.kind, to: k.to, kind: k.kind, note: k.note, dangling: !cardNames.has(k.to) })
    }
  }
  // 关系卡本身就是一条边：「甲—乙」拆成两端。
  for (const c of relationCards) {
    const m = /^(.+?)[—\-–~→]+(.+)$/.exec(c.name)
    if (m) {
      edges.push({ from: m[1].trim(), fromKind: '角色', to: m[2].trim(), kind: '关联', note: c.note, fromRelationCard: c.id })
    }
  }
  const crossKind = edges.filter((e) => {
    const to = cardSet.cards.find((c) => c.name === e.to)
    return to && to.kind !== e.fromKind
  })
  const dangling = edges.filter((e) => e.dangling)
  if (edges.length || dangling.length) {
    cardReadings.push({
      step: 'network',
      id: 'card-net',
      name: '卡·网络',
      anchor: { paras: [], para: null },
      value: {
        nodes: cardSet.cards.map((c) => ({ name: c.name, kind: c.kind })),
        edges: edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind })),
        crossKind: crossKind.length,
      },
      level: `${edges.length} 条边（跨类 ${crossKind.length}）`,
      note: `${cardSet.cards.length} 个卡节点、${edges.length} 条边` +
        `${crossKind.length ? `，其中跨类 ${crossKind.length} 条（事件↔角色↔道具这种）` : ''}。` +
        (dangling.length ? `**有 ${dangling.length} 条边指向不存在的卡**：${dangling.map((e) => `「${e.from}」→「${e.to}」`).join('、')}。` : ''),
      basis: '作者 2026-12-01：卡与卡之间（同类、跨类）都要建网络',
    })
  }

  // 天气 = 时间线 × 环境卡（作者 2026-12-01 给的例子：两者相交才生得出天气）。
  const timeLine = linesR.lines?.find((l) => l.id === 'line-time') ?? null
  if (timeLine?.status === '定' && timeLine.points.length && envCards.length) {
    cardReadings.push({
      step: 'cross',
      id: 'cross-weather',
      name: '卡×线·天气',
      anchor: { paras: envCards.flatMap((c) => c.entries.map((e) => e.para)), para: envCards[0].establishedAt },
      value: { env: envCards.map((c) => ({ name: c.name, at: c.establishedAt })), timePoints: timeLine.points.map((p) => p.para) },
      level: '两边都有，可以相交',
      note: `时间线在段 ${timeLine.points.map((p) => p.para).join('、')} 有推进/跳跃，` +
        `环境卡交代了 ${envCards.map((c) => `「${c.name}」`).join('、')}——天气、光线、季节这类东西要跟着时间变，` +
        '才落在这两个的相交处。',
      basis: '作者 2026-12-01：天气是时间线和环境卡相交的结果',
    })
  } else if (timeLine?.status === '定' && timeLine.points.length && !envCards.length) {
    cardReadings.push({
      step: 'cross',
      id: 'cross-weather',
      name: '卡×线·天气',
      anchor: { paras: timeLine.points.map((p) => p.para), para: timeLine.points[0]?.para ?? null },
      value: { env: [], timePoints: timeLine.points.map((p) => p.para) },
      level: '时间在走，环境没交代',
      note: '时间线有推进/跳跃，但没有环境卡——这时写天气、光线、季节，读者找不到依据，' +
        '只能当成凭空冒出来的。要么补环境卡，要么别在这类细节上使劲。',
      basis: '作者 2026-12-01：天气是时间线和环境卡相交的结果',
    })
  } else if (envCards.length) {
    // 有环境卡、没有时间线整体抽象：相交缺一半，照实说，并把缺的那半交出去。
    cardReadings.push({
      step: 'cross',
      id: 'cross-weather',
      name: '卡×线·天气',
      anchor: { paras: envCards.flatMap((c) => c.entries.map((e) => e.para)), para: envCards[0].establishedAt },
      value: { env: envCards.map((c) => ({ name: c.name, at: c.establishedAt })), timePoints: [] },
      level: '只有环境卡，没有时间线',
      note: `环境卡有（${envCards.map((c) => `「${c.name}」`).join('、')}），但没有时间线的整体抽象——` +
        '天气是这两样相交才生得出来的，缺一半就只能猜。给时间线一句整体走向，这条才判得了。',
      basis: '作者 2026-12-01：天气是时间线和环境卡相交的结果',
    })
  }

  const cards = {
    id: 'cards',
    name: '炼卡',
    status: cardSet.cards.length ? '定' : '未测',
    why: cardSet.cards.length
      ? null
      : '没有底账卡：角色 / 背景 / 设定 / 事件 / 伏笔 / 关系 / 道具 / 意象都没标。' +
        '卡是「本来是什么」，没有它，节点就只能看曲线，不能拿底账对。',
    cards: cardSet.cards,
    byKind: cardSet.byKind,
    readings: cardReadings,
    note: '卡和线同级、不是线的一部分：线管怎么变，卡管本来是什么。**卡也不是静态的**——一张卡是「交代 + 一路补」的时间线（作者 2026-12-01）。',
  }

  // ── ④ 锚定节点 ──
  // 节点有两个来源：线自己说的**转向点**（整体抽象给的那几处），以及氛围线的峰谷断点。
  // 转向点优先——它们才是「线在这里拐了」的整体判断；峰谷是曲线的局部读数。
  // 「有没有一条线定了整体走向」——后面好几步都先问这一句。
  const hasLine = (linesR.lines ?? []).some((l) => l.status === '定')
  // 「有没有一条线定了整体走向」——后面好几步都先问这一句。
  const wholeOk = whole.status === '定'
  const nodeList = whole.status === '定' ? anchorNodes({ seq, feats }) : []
  const turnNodes = (linesR.lines ?? []).flatMap((l) => (l.abstraction?.turns ?? []).map((t) => ({
    kind: '转向', para: t.para, v: seq.find((r) => r.para === t.para)?.v ?? 0, line: l.name, dir: t.dir,
  })))
  for (const tn of turnNodes) {
    const same = nodeList.find((n) => n.para === tn.para)
    if (same) { same.turnOf = tn.line; same.kind = `转向·${tn.line}` }
    else nodeList.push({ ...tn, kind: `转向·${tn.line}` })
  }
  nodeList.sort((a, b) => a.para - b.para)
  // ④ 节点密度随篇幅封顶：5000 段能冒出 3000 个「节点」，那等于没有节点。
  const nodeCap = Math.max(6, Math.ceil(paraCount / 30))
  let nodeNote = null
  if (nodeList.length > nodeCap) {
    const keep = [...nodeList].sort((a, b) => nodeWeight(b) - nodeWeight(a)).slice(0, nodeCap)
    nodeNote = `节点太密（${nodeList.length} 个），按重要度只留前 ${nodeCap} 个`
    nodeList.splice(0, nodeList.length, ...keep.sort((a, b) => a.para - b.para))
  }
  const wins = nodeList.length ? windowsFrom(nodeList, paraCount) : []
  const psyDense = linesR.lines?.find((l) => l.id === 'line-psych')?.pointsDense ?? []
  // 作者 2026-12-03：节点的「核心」是**变化的过程**；从这段过程里找核心角色，
  // 在辐射范围里找核心事件、核心场景等其他核心元素。
  const coreOf = (n, win) => {
    const prev = seq.find((r) => r.para === n.para - 1)
    const before = seq.filter((r) => r.para >= win.from && r.para <= n.para)
    const a = prev ? prev.v : (before[0]?.v ?? n.v)
    const from = prev ? n.para - 1 : win.from
    const b = n.v
    const dir = b > a ? '上扬' : b < a ? '下沉' : '持平'
    const inWin = (kinds) => cardSet.cards.filter((c) =>
      kinds.includes(c.kind) && c.entries.some((e) => e.para >= win.from && e.para <= win.to))
    const roles = inWin(['角色']).sort((x, y) => (y.changes?.length ?? 0) - (x.changes?.length ?? 0))
    const rolePick = roles[0]
    return {
      process: `段 ${from}→${n.para}：${a > 0 ? '+' : ''}${a} → ${b > 0 ? '+' : ''}${b}（${dir}${n.drop ? `，落差 ${n.drop}` : ''}）`,
      role: rolePick ? `${rolePick.kind}卡「${rolePick.name}」` : null,
      events: inWin(['事件']).map((c) => c.name).slice(0, 3),
      scenes: inWin(['环境', '背景', '世界背景']).map((c) => c.name).slice(0, 3),
    }
  }
  const nodes = nodeList.map((n, i) => {
    const win = wins[i] ?? { from: n.para, to: n.para }
    // 「这一处」的关系看节点前后各两段——段群窗口是拿来切群的，末几个节点常被切到只剩
    // 一段，用它算关系会一律判成「单线」，那就等于没算。
    const near = [Math.max(1, n.para - 2), Math.min(paraCount || n.para, n.para + 2)]
    const rel = relateIn(near, seq, psyDense)
    // 拿底账对：这一处之前，这些卡被补过几次（卡不是静态的，补过才算喂过底账）；
    // 这一处有没有被标「和卡不符」；有没有哪张卡到后面才交底。
    const filledBy = (card) => card.entries.filter((e) => e.para <= n.para).length
    const established = cardSet.cards.filter((c) => c.establishedAt <= n.para)
    const thin = established.filter((c) => filledBy(c) === 1 && c.entries.length === 1)
    const broken = cardSet.cards.filter((c) => c.breaks.some((b) => b.para >= win.from && b.para <= win.to))
    const late = cardSet.cards.filter((c) =>
      c.establishedAt > n.para && c.breaks.some((b) => b.para <= n.para))
    return {
      id: `n${i + 1}`,
      kind: n.kind,
      para: n.para,
      v: n.v,
      drop: n.drop ?? n.break ?? null,
      window: [win.from, win.to],
      weight: win.weight ?? 1,
      core: coreOf(n, win),
      relation: rel,
      cards: {
        established: established.length,
        thin: thin.map((c) => ({ id: c.id, kind: c.kind, name: c.name, establishedAt: c.establishedAt })),
        broken: broken.map((c) => ({ id: c.id, kind: c.kind, name: c.name, breaks: c.breaks })),
        late: late.map((c) => ({ id: c.id, kind: c.kind, name: c.name, establishedAt: c.establishedAt })),
      },
    }
  })
  const nodeStep = {
    id: 'nodes',
    name: '节点核验',
    // 节点从线来（线自己说的转向点 + 曲线的峰谷断点）。线定了就能找；「线×卡」只是
    // 在这一层之前多给一份位置上的对照，没有卡时不拦着核验。
    status: hasLine ? '定' : (wholeOk ? '未测' : '未定'),
    why: hasLine
      ? null
      : wholeOk ? '没有一条线定了整体走向，节点没有可锚的地方' : '上层未定：L1 全文核心树还没读出来',
    list: nodes,
    notes: nodes.length
      ? [`钉住 ${nodes.length} 个节点：${nodes.map((n) => `${n.kind}段${n.para}`).join('、')}。`,
        '节点归属核验，不再用节点切群。',
        ...(nodeNote ? [nodeNote + '——篇幅越长，阈值越严，否则每段都是节点。'] : [])]
      : ['这套曲线里没有达到阈值的节点（起伏都太小），所以没有锚。'],
  }

  // ── ⑤ 段落群（以节点为中心）──
  let groups = []
  if (nodeStep.status === '定') {
    let raw = groupDecl.length
      ? groupDecl.map(([a, b]) => ({ from: a, to: b, declared: true }))
      : wins.length
        ? wins.map((w) => ({ from: w.from, to: w.to, center: w.center, declared: false }))
        : [{ from: 1, to: paraCount, declared: false }]
    // ⑤ 连续小群（≤2 段）并入邻群：5000 段出 3000 个两点群，报告没法读。
    if (!groupDecl.length && raw.length > 1) {
      const merged = []
      for (const g of raw) {
        const size = g.to - g.from + 1
        if (size <= 2 && merged.length) merged[merged.length - 1].to = g.to
        else merged.push({ ...g })
      }
      raw = merged
    }
    groups = raw.map((g, i) => {
      const paras = Array.from({ length: g.to - g.from + 1 }, (_, k) => g.from + k)
      const inner = seq.filter((r) => r.para >= g.from && r.para <= g.to)
      const cnt = {}
      for (const r of inner) if (r.fn) cnt[r.fn] = (cnt[r.fn] ?? 0) + 1
      const fn = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
      const center = g.center ?? nodes.find((n) => n.para >= g.from && n.para <= g.to)?.para ?? null
      const delta = inner.length > 1 ? last(inner).v - inner[0].v : 0
      return {
        id: `g${i + 1}`,
        from: g.from,
        to: g.to,
        paras,
        center,
        declared: Boolean(g.declared),
        fn,
        delta,
        shape: delta >= 2 ? '爬升' : delta <= -2 ? '滑坡' : inner.length && inner.every((r) => r.v === inner[0].v) ? '平台' : '起伏',
      }
    })
  }
  const groupStep = {
    id: 'groups',
    name: '段落群',
    status: nodeStep.status === '定' ? '定' : '未定',
    why: nodeStep.status !== '定' ? '上层未定：L5 节点核验还没做' : null,
    list: groups,
    notes: groups.length
      ? [`${groups.length} 个段落群，${groupDecl.length ? '用标注给的切分（人判优先）' : wins.length ? '以节点为中心切' : '没有节点，整篇当一群'}。`]
      : [],
  }

  // ── ⑥ 剧情段（扩大）──
  const fnAt = new Map(seq.map((r) => [r.para, r.fn]))
  const cutAfter = new Set()
  for (let i = 0; i + 1 < seq.length; i += 1) {
    const a = seq[i]
    const b = seq[i + 1]
    if (Math.abs(b.v - a.v) >= BIG_DROP && ['转折', '释放', '回收'].includes(fnAt.get(b.para))) cutAfter.add(a.para)
  }
  let arcs = []
  if (groupStep.status === '定' && groups.length) {
    const runs = []
    for (const g of groups) {
      if (!runs.length) runs.push([g])
      else {
        const prev = last(last(runs))
        const cut = prev.paras.some((p) => cutAfter.has(p)) || g.paras.some((p) => cutAfter.has(p - 1))
        if (cut && last(runs).reduce((a, x) => a + x.paras.length, 0) >= MIN_ARC_PARAS) runs.push([g])
        else last(runs).push(g)
      }
    }
    // 太碎并回前一条；太多就合并最短的。
    while (runs.length > MAX_ARCS) {
      let at = 0
      for (let i = 1; i < runs.length; i += 1) {
        const len = (r) => r.reduce((a, g) => a + g.paras.length, 0)
        if (len(runs[i]) < len(runs[at])) at = i
      }
      const [moved] = runs.splice(at, 1)
      const into = Math.min(at, runs.length - 1)
      runs[into] = runs[into].concat(moved)
    }
    arcs = runs.map((r, i) => {
      const paras = r.flatMap((g) => g.paras).sort((a, b) => a - b)
      const inner = seq.filter((x) => x.para >= paras[0] && x.para <= last(paras))
      return {
        id: `a${i + 1}`,
        from: paras[0],
        to: last(paras),
        paras,
        groups: r.map((g) => g.id),
        swing: inner.length > 1 ? inner.slice(1).reduce((a, x, k) => a + Math.abs(x.v - inner[k].v), 0) : 0,
        delta: inner.length ? last(inner).v - inner[0].v : 0,
      }
    })
  }
  // 作者 2026-12-03：高潮的幅度有两层——作者预设幅度（对**该段所属剧情段的常态**的差值），
  // 读者实际感受幅度（铺垫越好、落差越大 → 加成；铺垫不行、落差小 → 反过来抑制）。
  for (const ar of arcs) {
    const inner = seq.filter((x) => x.para >= ar.from && x.para <= ar.to)
    if (!inner.length) continue
    const vals = inner.map((x) => x.v).sort((a, b) => a - b)
    const base = vals[Math.floor(vals.length / 2)] // 剧情段的常态（中位数）
    let pk = inner[0]
    for (const r of inner) if (Math.abs(r.v - base) > Math.abs(pk.v - base)) pk = r
    const before = inner.filter((r) => r.para < pk.para)
    // 偏高的那处是**高潮**，偏低的那处是**低谷**——都算节点，但说法不能混。
    const dir = pk.v >= base ? 1 : -1
    const edge = before.length
      ? (dir > 0 ? Math.min(...before.map((r) => r.v)) : Math.max(...before.map((r) => r.v)))
      : base
    const drop = dir * (pk.v - edge) // 落差永远是正的：朝事件方向走了多少
    // 铺垫：峰（谷）之前，一段段朝事件方向走的比例
    const rise = before.length
      ? before.filter((r, i, arr) => (dir > 0
        ? (i === 0 ? r.v > base : r.v > arr[i - 1].v)
        : (i === 0 ? r.v < base : r.v < arr[i - 1].v))).length
      : 0
    const pave = before.length ? Math.min(1, rise / before.length) : 0
    const authorAmp = Math.abs(pk.v - base)
    if (authorAmp < 1) continue // 差不到一级，谈不上高潮
    const coef = Math.max(0.6, Math.min(1.4,
      0.75 + 0.35 * Math.min(1, Math.max(0, drop / 6)) + 0.4 * pave))
    ar.climax = {
      kind: dir > 0 ? '高潮' : '低谷',
      base, peak: pk.v, at: pk.para, dir,
      authorAmp: Math.round(authorAmp * 10) / 10,
      drop, pave: Math.round(pave * 100) / 100,
      coef: Math.round(coef * 100) / 100,
      readerAmp: Math.round(authorAmp * coef * 10) / 10,
    }
  }
  const arcStep = {
    id: 'arcs',
    name: '单元剧情核验',
    status: groupStep.status === '定' ? '定' : '未定',
    why: groupStep.status !== '定' ? '上层未定：L6 段落群核验还没做' : null,
    list: arcs,
    notes: arcs.length
      ? [`${groups.length} 个段落群扩大成 ${arcs.length} 段剧情（按「转折 / 大落差」处断开）。`]
      : [],
  }

  // ── ⑦ 故事（再扩大）──
  const storyCount = Math.max(1, Math.ceil(chars / STORY_CHARS))
  let stories = []
  if (arcStep.status === '定') {
    if (storyCount <= 1) {
      stories = [{ id: 's1', from: 1, to: paraCount || 1, arcs: arcs.map((a) => a.id), scale: '单故事' }]
    } else {
      // 长篇：按最大的几处断裂切（段落越长的落差越优先），切成 storyCount 块。
      const cuts = [...(feats.gaps ?? []), ...(feats.peaks ?? []).map((p) => ({ to: p.para, d: 0 }))]
        .filter((c) => Number.isFinite(Number(c.to)))
        .sort((a, b) => Math.abs(b.d ?? 0) - Math.abs(a.d ?? 0))
        .slice(0, storyCount - 1)
        .map((c) => Number(c.to))
        .sort((a, b) => a - b)
      const bounds = [1, ...cuts.filter((c) => c > 1 && c <= paraCount), paraCount + 1]
      stories = []
      for (let i = 0; i + 1 < bounds.length; i += 1) {
        stories.push({
          id: `s${i + 1}`,
          from: bounds[i],
          to: bounds[i + 1] - 1,
          arcs: arcs.filter((a) => a.from >= bounds[i] && a.to < bounds[i + 1]).map((a) => a.id),
          scale: `${storyCount} 个故事之一`,
        })
      }
    }
  }
  const storyStep = {
    id: 'stories',
    name: '单元故事核验（含全文闭合）',
    status: arcStep.status === '定' ? '定' : '未定',
    why: arcStep.status !== '定' ? '上层未定：L7 单元剧情核验还没做' : null,
    list: stories,
    rule: `50 万字以内算 1 个故事；更大（几十上百万字）才切多个——这一篇 ${chars} 字，按 ${storyCount} 个算。`,
    notes: stories.length ? [`${stories.length} 个故事：${stories.map((s) => `${s.id}（段 ${s.from}–${s.to}，${s.arcs.join(' ')}）`).join('；')}。`] : [],
  }

  // ── 伏笔：不是线（作者 2026-12-01），有长有短，按跨度落在段落群 / 剧情段 / 故事上 ──
  const fubi = linesR.fubi ?? []
  const place = (from, to) => fubi.filter((f) => f.from >= from && f.to <= to)
  groupStep.fubi = groups.map((g) => ({ id: g.id, items: place(g.from, g.to) })).filter((x) => x.items.length)
  arcStep.fubi = arcs.map((a) => ({ id: a.id, items: place(a.from, a.to) })).filter((x) => x.items.length)
  storyStep.fubi = stories.map((s) => ({ id: s.id, items: place(s.from, s.to) })).filter((x) => x.items.length)
  if (fubi.length && arcStep.status === '定') {
    const count = (lv) => fubi.filter((f) => f.level === lv).length
    arcStep.notes.push(
      `伏笔 ${fubi.length} 处（${fubi.map((f) => `段 ${f.from}–${f.to}：${f.level}`).join('；')}）——` +
      '伏笔不是一条贯穿全文的线，所以按它跨的单元剧情来读（作者 2026-12-01）。',
    )
  }

  // ── ⑧⑨⑩⑪ 最细的几层：读数，不是判断 ──
  const linkR = modules.link ?? null
  const langR = modules.language ?? null
  const linkDetail = linkR?.detailMetrics ?? {}
  const langDetail = langR?.detailMetrics ?? {}

  const parasReadings = []
  if (linkR && !linkR.unmeasured && bodyRows.length > 1) {
    parasReadings.push({
      step: 'text',
      id: 'para-link',
      name: '段与段·串联',
      anchor: { paras: [1, paraCount], para: null },
      value: {
        pairs: linkR.pairs,
        ok: linkR.ok,
        judged: linkR.judged,
        coverage: linkR.coverage,
        kinds: linkR.kinds,
      },
      level: linkR.lowConfidence ? '低置信' : linkR.baseRate >= 0.9 ? '接得上' : '有断点',
      note: `串联 ${linkR.ok}/${linkR.judged} 对（${Math.round((linkR.rate ?? 0) * 100)}% 的已判相邻段接上）` +
        `${linkR.lowConfidence ? '，**低置信**：自动判的只覆盖看得见的部分' : ''}` +
        `；自动判的覆盖 ${Math.round((linkR.coverage ?? 0) * 100)}% 的相邻段；用了 ${linkR.kinds?.length ?? 0} 种接法。`,
      basis: '衔接模块（串口 / 代词 / 共同要素）',
    })
  }

  const sentsReadings = []
  if (langR) {
    sentsReadings.push({
      step: 'text',
      id: 'sent-break',
      name: '句与句·断句',
      anchor: { paras: [1, paraCount], para: null },
      value: { sentences: langDetail.sentences ?? null, broken: langDetail.broken_sentences ?? 0 },
      level: (langDetail.broken_sentences ?? 0) > 0 ? '有断句问题' : '断得开',
      note: `全文 ${langDetail.sentences ?? '—'} 句，断句不当 ${langDetail.broken_sentences ?? 0} 处。`,
      basis: '语言文字模块（断句）',
    })
    const longList = []
    for (const r of bodyRows ?? []) {
      for (const s of String(r.text ?? '').split(/[。！？；]+/).map((x) => x.trim()).filter(Boolean)) {
        if (s.length >= 40) longList.push({ para: Number(r.para), len: s.length })
      }
    }
    sentsReadings.push({
      step: 'text',
      id: 'sent-long',
      name: '句与句·一口气',
      anchor: { paras: longList.slice(0, 3).map((x) => x.para), para: longList[0]?.para ?? null },
      value: { long: longList.length },
      level: longList.length ? '有长句' : '好读',
      note: longList.length
        ? `40 字以上的句子 ${longList.length} 句（最长 ${Math.max(...longList.map((x) => x.len))} 字，在段 ${longList[0].para}）——长句本身不错，连成一片才是一口气读不完。`
        : '没有 40 字以上的句子。',
      basis: '作者 2026-11-14：段落长度、断句、具体化',
    })
  }

  const clauseReadings = []
  if (langR) {
    clauseReadings.push({
      step: 'text',
      id: 'clause-bloat',
      name: '句内结构·臃肿',
      anchor: { paras: langR.hits?.map((h) => h.para).filter((p) => p != null).slice(0, 4) ?? [], para: null },
      value: { bloat: langDetail.bloat_deduct ?? 0, concrete: langDetail.concrete_rate ?? null, floating: langDetail.floating_emotions ?? 0 },
      level: (langDetail.bloat_deduct ?? 0) > 0 ? '一句挤了多件事' : (langDetail.floating_emotions ?? 0) > 0 ? '情感在飘' : '句内干净',
      note: `一句里挤了两三件事的地方扣 ${fmt(langDetail.bloat_deduct ?? 0, 2)}；` +
        `情感悬空（没落到具体的物上）${langDetail.floating_emotions ?? 0} 处；具体化 ${fmt((langDetail.concrete_rate ?? 0) * 100, 0)}%。`,
      basis: '语言文字模块（臃肿 / 具体化 / 悬空情感）',
    })
  }

  const moreReadings = []
  const reps = repeats(bodyRows)
  if (reps.length) {
    moreReadings.push({
      step: 'text',
      id: 'more-repeat',
      name: '其他·重复',
      anchor: { paras: reps[0].paras, para: reps[0].paras[0] ?? null },
      value: reps,
      level: reps[0].n >= 5 ? '同一个说法反复出现' : '有几处重复',
      note: reps.map((r) => `「${r.gram}」×${r.n}（段 ${r.paras.join('、')}）`).join('；') +
        '。重复可以是调子，也可以是懒——由 DSH 判。',
      basis: '作者 2026-12-01：更细的地方',
    })
  }
  const punct = punctuation(bodyRows)
  if (punct.heavy) {
    moreReadings.push({
      step: 'text',
      id: 'more-punct',
      name: '其他·标点',
      anchor: { paras: [], para: null },
      value: punct,
      level: '标点用得重',
      note: `省略号 ${punct.ellipsis} 处、感叹号 ${punct.bangs} 处，共 ${punct.sentences} 句。标点是语气，用多了语气就一样了。`,
      basis: '作者 2026-12-01：更细的地方',
    })
  }

  const independent = '这一层是从原文直接量出来的**原料**，不是判断——上层没定时也照量，但别拿它当结论。'

  // ── 十步包装：作者 2026-12-01 给的顺序 ──
  //   全局 → 抽线+炼卡 → 线关联+卡组网 → 按位置分析线×卡 → 找节点 →
  //   节点辐射段落群 → 段落群辐射剧情段 → 剧情段辐射单个完整故事 → 手法 → 文字
  const netReading = cardReadings.find((r) => r.id === 'card-net')
  const cardNet = netReading?.value ?? { nodes: [], edges: [], crossKind: 0 }

  // 线 × 卡：在文章的位置上，哪条线从哪张卡上穿过。
  const crossPairs = []
  for (const c of cardSet.cards) {
    for (const l of linesR.lines ?? []) {
      if (l.status !== '定') continue
      // 「按位置」= 线**在这里拐了**的地方，不是随便哪一段。氛围线没有转向点，就不参与这一层。
      const turns = (l.abstraction?.turns ?? []).map((t) => t.para)
      const at = turns.filter((tp) => c.entries.some((e) => Math.abs(e.para - tp) <= 1))
      if (at.length) crossPairs.push({ card: c.name, kind: c.kind, line: l.name, at })
    }
  }

  const extractStep = {
    id: 'extract',
    no: 2,
    name: '抽线 + 炼卡',
    status: hasLine || cardSet.cards.length ? '定' : wholeOk ? '未测' : '未定',
    why: !wholeOk
      ? '上层未定：L1 全文核心树还没读出来'
      : hasLine || cardSet.cards.length
        ? null
        : '线和卡都还没有：线要整体抽象（lines），卡要分类建（cards）',
    lines: linesR.lines,
    notLines: lines.notLines,
    cards: cardSet.cards,
    byKind: cardSet.byKind,
    readings: cardReadings.filter((r) => r.step === 'extract'),
    notes: [],
  }
  const networkStep = {
    id: 'network',
    no: 3,
    name: '线关联 + 卡组网',
    status: extractStep.status === '定' ? '定' : '未定',
    why: extractStep.status !== '定' ? '上层未定：线的整体抽象或卡还没出来' : null,
    lineRelations: linesR.relations ?? [],
    cardNetwork: cardNet,
    readings: cardReadings.filter((r) => r.step === 'network'),
    notes: [],
  }
  if (networkStep.status === '定') {
    if (networkStep.lineRelations.length) {
      for (const r of networkStep.lineRelations) networkStep.notes.push(`${r.pair.join(' × ')}：${r.note}`)
    } else {
      networkStep.notes.push('线之间还没有可比的两条（每条线的整体抽象都要有，才谈得上关联）。')
    }
    if (cardNet.edges?.length) {
      networkStep.notes.push(
        `卡网络：${cardNet.nodes.length} 个节点、${cardNet.edges.length} 条边（跨类 ${cardNet.crossKind}）` +
        `${cardNet.edges.some((e) => !cardNet.nodes.some((n) => n.name === e.to)) ? '——有边指向不存在的卡' : ''}。`,
      )
    }
  }
  const crossStep = {
    id: 'cross',
    no: 4,
    name: '线 × 卡（按位置）',
    status: networkStep.status === '定' && cardSet.cards.length ? '定' : (networkStep.status === '定' ? '未测' : '未定'),
    why: networkStep.status !== '定'
      ? '上层未定：L3 线关联 + 卡组网还没做'
      : cardSet.cards.length ? null : '没有卡，线在位置上没有可对的东西',
    pairs: crossPairs,
    readings: cardReadings.filter((r) => r.step === 'cross'),
    notes: crossPairs.length
      ? [`${new Set(crossPairs.flatMap((p) => p.at)).size} 个位置上出现线×卡相交（共 ${crossPairs.length} 组卡×线）：` + crossPairs.map((p) => `${p.card}×${p.line}（段 ${p.at.join('、')}）`).join('；') + '。']
      : ['这一版没有线×卡相交的位置——要么线没有转向点，要么卡的位置和线对不上。'],
  }
  // ── 双边预警：卡组动了线没动 / 线动了卡组没动 ──
  // 作者 2026-12-01：「这个预警是双边的，有可能是卡组的问题，也有可能是线的问题。」
  // 所以只报「两边对不上」，**不判是谁的错**，把两种可能一起交出去。
  const lineTurnPts = []
  for (const l of linesR.lines ?? []) {
    for (const tn of l.abstraction?.turns ?? []) lineTurnPts.push({ para: tn.para, line: l.name })
  }
  // ── 双边预警 + **单边对照**（作者 2026-12-01：预警是双边的，谁的问题要试出来）──
  // 「并不是只改一边就行，而是要多次尝试（改A不动B、改B不动A、改部分A不动B、
  //   改部分B不动A、改部分A并改部分B……），并进行对照验证。」
  const trialPlan = (sideA, sideB) => [
    { trial: 'T1', change: `只改 A（${sideA}）一半：补足铺垫/来由，B 不动`, expect: '预警还在 → 说明不是 A 的锅（或只补了一半）' },
    { trial: 'T2', change: `只改 A（${sideA}）到完整，B 不动`, expect: '预警消失 → A 是主因；还在 → 看 T3' },
    { trial: 'T3', change: `只改 B（${sideB}），A 不动`, expect: '预警消失 → B 是主因；还在 → 两边都有份' },
    { trial: 'T4', change: `只改 B（${sideB}）一半：让转向/状态挪一点，A 不动`, expect: '预警变形（换到别处）→ 记下新位置，回到 T1' },
    { trial: 'T5', change: `A 改一部分、B 也改一部分`, expect: '预警消失且相邻读数没变坏 → 两边各让一步就是这个解' },
    { trial: 'T6', change: '把 T1~T5 里预警消失的改法再退回半步', expect: '看它会不会又冒出来——冒出来说明只差一口气，退过头了' },
  ]
  const crossWarnings = []
  if (crossStep.status === '定') {
    const usedLineTurns = new Set()
    for (const c of cardSet.cards) {
      for (const ch of c.changes ?? []) {
        // 先找正对上的，再退一格看 ±1——不然「段 7、段 8」两个转向点会被一次匹配吃掉一个。
        const exact = lineTurnPts.find((t) => t.para === ch.to.para)
        const hit = exact ?? lineTurnPts.find((t) => Math.abs(t.para - ch.to.para) <= 1)
        if (hit) usedLineTurns.add(`${hit.line}|${hit.para}`)
        else {
          crossWarnings.push({
            sig: `bi:card:${c.name}:${ch.to.para}`,
            kind: '卡组变了、线没动',
            at: ch.to.para,
            text: `卡组「${c.name}」在段 ${ch.to.para} 从「${ch.from.note || '—'}」变成「${ch.to.note || '—'}」，` +
              '但同一处没有任何一条线在拐。**这是双边的**：要么是卡组的问题（这次变化没铺垫、读者不知道它怎么变的），' +
              '要么是线的问题（该拐的地方没拐，情绪/剧情没跟上角色的变化）。',
            sides: { A: `卡组「${c.name}」在段 ${ch.to.para} 的变化`, B: '线的转向' },
          })
        }
      }
    }
    for (const t of lineTurnPts) {
      if (usedLineTurns.has(`${t.line}|${t.para}`)) continue
      crossWarnings.push({
        sig: `bi:line:${t.line}:${t.para}`,
        kind: '线拐了、卡组没变',
        at: t.para,
        text: `${t.line}在段 ${t.para} 拐了向，但同一处没有任何卡组的状态在变。**这也是双边的**：` +
          '要么是线的问题（这一拐没有来由，前面没给足底账），要么是卡组的问题（角色/背景/事件该跟着变却没标出来）。',
        sides: { A: `${t.line}在段 ${t.para} 的转向`, B: '卡组的状态' },
      })
    }
  }
  for (const w of crossWarnings) w.trials = trialPlan(w.sides.A, w.sides.B)
  crossStep.warnings = crossWarnings
  crossStep.notes = (crossStep.notes ?? []).concat(
    crossWarnings.length
      ? [`**预警 ${crossWarnings.length} 处（双边）**——每一处后面都跟一份**单边对照**：不是改一边就算数，` +
        '要 T1~T6 这样反复试、每次只动一边或各动一半，再对照读数看预警消没消、变形没变形。']
      : ['线和卡在位置上对得上：卡组每次变化都有线跟着拐，线的每次转向也有卡组跟着变。'],
  )
  const deviceStep = {
    id: 'devices',
    no: 9,
    name: '手法',
    status: nodeStep.status === '定' ? '定' : '未定',
    why: nodeStep.status !== '定' ? '上层未定：节点还没锚定，手法没有可挂的地方' : null,
    readings: [...(nodeStep.psych?.readings ?? []), ...(nodeStep.devices ?? [])],
    psych: nodeStep.psych,
    devices: nodeStep.devices,
    deviceWarnings: nodeStep.deviceWarnings ?? [],
    notes: [],
  }
  const textStep = {
    id: 'text',
    no: 10,
    name: '文字',
    status: bodyRows.length ? '定' : '未定',
    why: bodyRows.length ? null : '没有正文',
    independent,
    readings: [...parasReadings, ...sentsReadings, ...clauseReadings, ...moreReadings],
    notes: [],
  }

  const steps = [whole, extractStep, networkStep, crossStep, nodeStep, groupStep, arcStep, storyStep, deviceStep, textStep]
    .map((s) => {
      // 编号与名字统一从 STEPS 取，免得两处各写一份、后面对不上。
      const meta = STEPS.find((x) => x.id === s.id)
      return { ...s, no: meta?.no ?? s.no ?? null, name: meta?.name ?? s.name }
    })

  return {
    steps,
    positions: { groups, arcs, stories, nodes, cards: cardSet.cards, lines: linesR.lines },
    psychCurve,
    gates: Object.fromEntries(steps.map((s) => [s.id, s.status])),
  }
}

const FUNC_CHARS = new Set('的了是在和就不都也很有这那个一我他她它们着过又而与其并且或者么什怎之已把被让给对向从没不会能可要很更最太些'.split(''))

/** 反复出现的四字短语：不管作者想不想，读者会记住它。 */
function repeats(bodyRows, min = 3) {
  const cnt = new Map()
  const where = new Map()
  for (const r of bodyRows ?? []) {
    const text = String(r.text ?? '')
    for (const seg of text.match(/[\u4e00-\u9fa5]+/g) ?? []) {
      for (let i = 0; i + 4 <= seg.length; i += 1) {
        const g = seg.slice(i, i + 4)
        // 全是虚词的片段没有信息量，不报。
        if ([...g].filter((c) => FUNC_CHARS.has(c)).length >= 3) continue
        cnt.set(g, (cnt.get(g) ?? 0) + 1)
        if (!where.has(g)) where.set(g, [])
        const w = where.get(g)
        if (!w.includes(Number(r.para))) w.push(Number(r.para))
      }
    }
  }
  return [...cnt.entries()]
    .filter(([, n]) => n >= min)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([g, n]) => ({ gram: g, n, paras: where.get(g).slice(0, 6) }))
}

/** 标点：省略号 / 感叹号的密度。 */
function punctuation(bodyRows) {
  let sentences = 0
  let ellipsis = 0
  let bangs = 0
  for (const r of bodyRows ?? []) {
    const text = String(r.text ?? '')
    sentences += text.split(/[。！？；]+/).map((x) => x.trim()).filter(Boolean).length
    ellipsis += (text.match(/……|\.{3,}/g) ?? []).length
    bangs += (text.match(/[！!]/g) ?? []).length
  }
  return {
    sentences,
    ellipsis,
    bangs,
    heavy: ellipsis + bangs >= Math.max(3, Math.round(sentences * 0.15)),
  }
}

// ─────────────────────────────────────────────────────────────
// 手法：挂在节点上（作者 2026-12-01 确认）
// ─────────────────────────────────────────────────────────────

export const DEVICE_LABELS = { inner: '内心活动', pov: '视角变化', micro: '细微波动' }

/**
 * 节点三手段，**按两条线的关系分支判**（作者 4.4.3）：
 *
 *   同起同伏 → 手段的作用是**转移注意力、防平滑**
 *   此起彼伏 → 手段的作用变成**衔接与解释、收束同步**
 */
export function judgeDevices({ nodes, deviceRows }) {
  const readings = []
  const warnings = []
  for (const node of nodes) {
    // 只认**正好落在节点这一段**的手法；±1 的算参考——把附近一段也算上，
    // 相邻两个节点会把同一处手法各算一次，读起来像写了两遍。
    const exact = (deviceRows ?? []).filter((d) => Number(d.para) === node.para)
    const near = exact.length
      ? exact
      : (deviceRows ?? []).filter((d) => Math.abs(Number(d.para) - node.para) <= 1)
    const has = {
      inner: near.some((d) => d.inner != null),
      pov: near.some((d) => d.pov != null),
      micro: near.some((d) => d.micro != null),
    }
    const present = Object.keys(has).filter((k) => has[k])
    const rel = node.relation?.relation ?? null
    let expected = null
    if (rel === '同起同伏') {
      expected = {
        purpose: '转移注意力、防平滑',
        inner: '内心与表现出来的样子要冲突',
        pov: '借其他角色（本场戏里的角色）强化核心，不能喧宾夺主',
        micro: '添波折和不确定，让读者一直提着一口气',
      }
    } else if (rel === '此起彼伏') {
      expected = {
        purpose: '衔接与解释、收束同步',
        inner: '把两条线错开的原因解释清楚',
        pov: '控制错位的时长，让氛围自然回到同步',
        micro: '错位期间的压抑要短，别把读者情绪拖没了活性',
      }
    }
    readings.push({
      step: 'devices',
      id: `dev-${node.id}`,
      name: `节点·${node.kind}`,
      anchor: { paras: [node.para, node.para], para: node.para, group: null, arc: null },
      value: { has, present, count: present.length },
      level: expected ? (present.length === 0 ? '一个都没写' : `${present.length}/3`) : '线关系未定',
      gated: !expected,
      note: expected
        ? `这一处${rel}，按作者口径三手段的作用是「${expected.purpose}」；` +
          `缺的是 ${['inner', 'pov', 'micro'].filter((k) => !has[k]).map((k) => DEVICE_LABELS[k]).join('、') || '—'}。`
        : '这一处两条线的关系还没定，所以不判该不该有手段（上层没定，不许判下层）。',
      basis: '补充依据 4.4.3（节点三手段）',
      expectations: expected,
    })
    if (expected && present.length === 0) {
      warnings.push(
        `段 ${node.para}（${node.kind}）这一处**一样手段都没有**，而两条线是${rel}——` +
        `按作者口径这里该用「${expected.purpose}」；` +
        (rel === '同起同伏'
          ? '没有手法，曲线就是一条平滑的坡，读者到这里会松。'
          : '没有手法，两条线为什么错开就没人解释，读者会觉得角色的反应没道理。'),
      )
    }
  }
  return { readings, warnings }
}

/** 节点窗口 → 段落群 / 剧情段 / 单元 / 全文 / 核心 id（读数位置锚点要能互转）。 */
export function locateFor(para, positions) {
  const group = (positions?.groups ?? []).find((g) => para >= g.from && para <= g.to) ?? null
  const arc = (positions?.arcs ?? []).find((a) => para >= a.from && para <= a.to) ?? null
  const story = (positions?.stories ?? []).find((s) => para >= s.from && para <= s.to) ?? null
  const node = (positions?.nodes ?? []).find((n) => Math.abs(n.para - para) <= NODE_REACH) ?? null
  // 0.5.15 新锚点：旧 positions 先做兜底；新结构对象有了就优先用新的。
  const chapter = (positions?.chapters ?? []).find((c) => para >= c.from && para <= c.to) ?? null
  const unitPlot = (positions?.unitPlots ?? []).find((u) => para >= u.from && para <= u.to) ?? arc
  const unitStory = (positions?.unitStories ?? []).find((u) => para >= u.from && para <= u.to) ?? null
  const core = (positions?.cores ?? []).find((c) => {
    if (Array.isArray(c.paras)) return para >= c.paras[0] && para <= c.paras[1]
    if (Number.isFinite(Number(c.from)) && Number.isFinite(Number(c.to))) return para >= Number(c.from) && para <= Number(c.to)
    return false
  }) ?? null
  return {
    para,
    chapter: chapter?.id ?? null,
    group: group?.id ?? null,
    unitPlot: unitPlot?.id ?? null,
    unitStory: unitStory?.id ?? null,
    whole: positions ? (positions.whole?.id ?? 'whole') : null,
    core: core?.id ?? null,
    node: node?.id ?? null,
    // 旧名兼容一版：报告不写，代码/旧测试还能读。
    arc: arc?.id ?? null,
    story: story?.id ?? null,
  }
}

export const NODE_NEAR = NODE_REACH
