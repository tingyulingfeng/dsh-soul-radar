/**
 * L1 核心树：章 → 段落群 → 单元剧情核心 → 单元剧情 → 单元故事核心 → 单元故事 → 全文核心。
 *
 * 0.5.15 边界（作者 2026-12-12）：
 *   · L1 只产核心树，**不产曲线**；曲线是 L2 的事。
 *   · 每个核心都要带「变化的过程」一句话，P5~P8 才有东西可对。
 *   · 章级标注缺失不崩：降级成按段落群推断，`chapterStatus: 未测`。
 *
 * 这里只用**已有的自然标注**：chapters / groups / cards / p1Rows。
 * 不要求另填 cores 表；没有证据就报未测，不硬凑。
 */

import { buildCards } from './pipeline.js'

const finite = (x) => Number.isFinite(Number(x))
const num = (x) => Number(x)
const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0)
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const round = (x) => Math.round(x)
const fmt = (x, d = 1) => (finite(x) ? num(x).toFixed(d) : '—')
const dirText = (d) => (d > 0 ? '向上' : d < 0 ? '向下' : d === 0 ? '持平' : '未测')

const chapterOf = (chapters, para) =>
  (chapters ?? []).find((c) => para >= c.from && para <= c.to) ?? null

/** 章：有就校验；没有/坏了就整篇一章并标未测。 */
function normalizeChapters(raw, paraCount) {
  const n = Math.max(1, Number(paraCount) || 1)
  const fallback = [{
    id: 'ch1', from: 1, to: n, summary: '', startsUnit: true, endsUnit: true, flashback: false,
  }]
  if (!Array.isArray(raw) || !raw.length) {
    return { chapters: fallback, status: '未测', source: '默认整篇', notes: ['没有章级标注：按整篇一章降级'] }
  }
  const list = raw.map((c, i) => ({
    id: String(c?.id ?? `ch${i + 1}`),
    from: Number(c?.from),
    to: Number(c?.to),
    summary: String(c?.summary ?? ''),
    startsUnit: Boolean(c?.startsUnit),
    endsUnit: Boolean(c?.endsUnit),
    flashback: Boolean(c?.flashback),
  }))
    .filter((c) => finite(c.from) && finite(c.to) && c.from >= 1 && c.to >= c.from && c.to <= n)
    .sort((a, b) => a.from - b.from)
  if (!list.length) {
    return { chapters: fallback, status: '未测', source: '章级标注不可用', notes: ['章级标注没有一条可用：按整篇一章降级'] }
  }
  let ok = list[0].from === 1 && list[list.length - 1].to === n
  for (let i = 1; i < list.length; i += 1) if (list[i].from <= list[i - 1].to) ok = false
  if (!ok) {
    return {
      chapters: fallback,
      status: '未测',
      source: '章级标注不完整',
      notes: ['章级标注没覆盖 1..末段或有重叠：按整篇一章降级'],
    }
  }
  return { chapters: list, status: '定', source: '标注', notes: [] }
}

/** 一张意象卡的 states → 严格相邻的连续段。 */
function runsOf(card) {
  const paras = [...new Set((card.entries ?? []).map((e) => Number(e.para)).filter((p) => finite(p) && p >= 1))]
    .sort((a, b) => a - b)
  const runs = []
  let cur = null
  for (const p of paras) {
    if (!cur || p !== cur.to + 1) {
      cur = { imageId: card.id, name: card.name, from: p, to: p, paras: [p] }
      runs.push(cur)
    } else {
      cur.to = p
      cur.paras.push(p)
    }
  }
  return runs
}

/** 意象卡切段落群；没有意象卡返回 null。 */
function imageGroups(cardRows, paraCount, chapters) {
  const { cards } = buildCards(cardRows, paraCount)
  const imageCards = cards.filter((c) => c.kind === '意象')
  const candidates = imageCards.flatMap((c) => runsOf(c))
  if (!candidates.length) return null
  const n = Math.max(1, Number(paraCount) || 1)
  const byPara = new Map()
  for (const r of candidates) {
    for (const p of r.paras) {
      if (!byPara.has(p)) byPara.set(p, [])
      byPara.get(p).push(r)
    }
  }
  const primaryOf = new Map()
  for (const [p, list] of byPara) {
    const best = [...list].sort((a, b) =>
      (b.to - b.from) - (a.to - a.from) || a.from - b.from || String(a.imageId).localeCompare(String(b.imageId)))[0]
    primaryOf.set(p, best)
  }
  const groups = []
  const stray = []
  let cur = null
  for (let p = 1; p <= n; p += 1) {
    const primary = primaryOf.get(p) ?? null
    if (!primary) {
      stray.push(p)
      cur = null
      continue
    }
    if (!cur || cur.primaryImage !== primary.imageId || cur.to !== p - 1) {
      cur = {
        id: `段落群${groups.length + 1}`,
        from: p,
        to: p,
        paras: [p],
        primaryImage: primary.imageId,
        imageIds: [],
        imageNames: [],
      }
      groups.push(cur)
    }
    cur.to = p
    cur.paras.push(p)
  }
  for (const g of groups) {
    const ids = new Set()
    const names = new Set()
    for (const p of g.paras) {
      for (const r of byPara.get(p) ?? []) {
        ids.add(r.imageId)
        names.add(r.name)
      }
    }
    g.imageIds = [...ids]
    g.imageNames = [...names]
    const chs = (chapters ?? []).filter((c) => g.to >= c.from && g.from <= c.to).map((c) => c.id)
    g.chapterIds = chs
    g.crossChapter = chs.length > 1
  }
  return { groups, stray, source: '意象卡', status: stray.length || !groups.length ? '未测' : '定' }
}

/** 没有意象卡：退回标注 groups；连 groups 都没有就整篇一群。 */
function fallbackGroups(groupDecl, paraCount, chapters) {
  const n = Math.max(1, Number(paraCount) || 1)
  const decl = Array.isArray(groupDecl)
    ? groupDecl
      .map((g) => Array.isArray(g) ? { from: Number(g[0]), to: Number(g[1]) } : { from: Number(g?.from), to: Number(g?.to) })
      .filter((g) => finite(g.from) && finite(g.to) && g.from >= 1 && g.to >= g.from && g.to <= n)
      .sort((a, b) => a.from - b.from)
    : []
  if (decl.length) {
    return {
      groups: decl.map((g, i) => ({
        id: `段落群${i + 1}`,
        from: g.from,
        to: g.to,
        paras: Array.from({ length: g.to - g.from + 1 }, (_, k) => g.from + k),
        primaryImage: null,
        imageIds: [],
        imageNames: [],
        chapterIds: (chapters ?? []).filter((c) => g.to >= c.from && g.from <= c.to).map((c) => c.id),
        crossChapter: false,
      })),
      stray: [],
      source: '标注（非意象）',
      status: '未测',
    }
  }
  return {
    groups: [{
      id: '段落群1',
      from: 1,
      to: n,
      paras: Array.from({ length: n }, (_, k) => k + 1),
      primaryImage: null,
      imageIds: [],
      imageNames: [],
      chapterIds: (chapters ?? []).map((c) => c.id),
      crossChapter: false,
    }],
    stray: [],
    source: '默认整篇',
    status: '未测',
  }
}

/** 段落群上的群值（只用 token；这不是曲线对象）。 */
function groupValues(groups, p1Rows) {
  const byPara = new Map()
  for (const r of p1Rows ?? []) {
    const p = Number(r?.para)
    if (!finite(p)) continue
    const v = finite(r.v)
      ? num(r.v)
      : (finite(r.direction) && finite(r.strength) ? num(r.direction) * num(r.strength) : null)
    byPara.set(p, { v, fn: String(r.function ?? '') })
  }
  return groups.map((g) => {
    const rows = g.paras.map((p) => byPara.get(p)).filter(Boolean).filter((r) => finite(r.v))
    return {
      id: g.id,
      v: rows.length ? rows.reduce((a, r) => a + num(r.v), 0) / rows.length : null,
      n: rows.length,
      fns: [...new Set(rows.map((r) => r.fn).filter(Boolean))],
    }
  })
}

const evidenceAt = (bodyRows, para) => {
  const row = (bodyRows ?? []).find((r) => Number(r.para) === Number(para))
  const text = String(row?.text ?? '').trim()
  return { para, quote: text.slice(0, 24) }
}

/** 事件卡状态变化 → 单元剧情核心。 */
function eventCores(cardRows, groups, values, bodyRows, paraCount) {
  const { cards } = buildCards(cardRows, paraCount)
  const out = []
  for (const card of cards.filter((c) => c.kind === '事件')) {
    const changes = card.changes?.length
      ? card.changes
      : (card.entries?.length >= 2 ? [{ from: card.entries[0], to: card.entries[card.entries.length - 1] }] : [])
    for (const ch of changes) {
      const fp = Number(ch.from?.para)
      const tp = Number(ch.to?.para)
      const fi = groups.findIndex((g) => fp >= g.from && fp <= g.to)
      const ti = groups.findIndex((g) => tp >= g.from && tp <= g.to)
      if (fi < 0 || ti < 0) continue
      const lo = Math.min(fi, ti)
      const hi = Math.max(fi, ti)
      const gs = groups.slice(lo, hi + 1)
      const vA = values[lo]?.v
      const vB = values[hi]?.v
      const direction = finite(vA) && finite(vB) ? sign(num(vB) - num(vA)) : null
      const amplitude = finite(vA) && finite(vB) ? Math.abs(num(vB) - num(vA)) : null
      const before = String(ch.from?.note || '（未记状态）')
      const after = String(ch.to?.note || '（未记状态）')
      const text = `从「${before}」到「${after}」` +
        (direction == null ? '（方向/幅度未测）' : `（${dirText(direction)}，幅度 ${fmt(amplitude)} 级）`)
      out.push({
        fromGroup: lo,
        toGroup: hi,
        groups: gs.map((g) => g.id),
        from: gs[0].from,
        to: gs[gs.length - 1].to,
        process: {
          before, after, direction, amplitude,
          evidence: [evidenceAt(bodyRows, fp), evidenceAt(bodyRows, tp)],
          text,
        },
        source: '工具自推',
        basis: '事件卡',
        confidence: direction == null ? '中' : '高',
      })
    }
  }
  return out
}

/** 群级 token 方向变化 → 单元剧情核心（事件卡没有时的第二来源）。 */
function tokenCores(groups, values, bodyRows) {
  const out = []
  for (let i = 1; i < groups.length; i += 1) {
    const a = values[i - 1]?.v
    const b = values[i]?.v
    if (!finite(a) || !finite(b)) continue
    const dv = num(b) - num(a)
    const turn = (values[i]?.fns ?? []).some((fn) => ['转折', '释放', '回收'].includes(fn))
    if (Math.abs(dv) < 1 && !turn) continue
    if (sign(dv) === 0) continue
    const gs = groups.slice(i - 1, i + 1)
    const direction = sign(dv)
    const amplitude = Math.abs(dv)
    out.push({
      fromGroup: i - 1,
      toGroup: i,
      groups: gs.map((g) => g.id),
      from: gs[0].from,
      to: gs[1].to,
      process: {
        before: `${fmt(a)} 级`,
        after: `${fmt(b)} 级`,
        direction,
        amplitude,
        evidence: [evidenceAt(bodyRows, gs[0].to), evidenceAt(bodyRows, gs[1].from)],
        text: `从 ${fmt(a)} 级到 ${fmt(b)} 级（${dirText(direction)}，幅度 ${fmt(amplitude)} 级）`,
      },
      source: '工具自推',
      basis: '群级 token',
      confidence: '中',
    })
  }
  return out
}

function dedupeCores(cores) {
  const seen = new Set()
  return cores.filter((c) => {
    const key = `${c.basis}|${c.fromGroup}-${c.toGroup}|${c.process.text}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function buildUnitPlots(cores, groups) {
  return cores.map((core, i) => {
    const weight = 1 + Math.min(3, Math.abs(core.process.amplitude ?? 0) / 2) + (core.process.direction ? 1 : 0)
    const radius = clamp(round(weight), 1, 6)
    const lo = Math.max(0, core.fromGroup - radius)
    const hi = Math.min(groups.length - 1, core.toGroup + radius)
    const gs = groups.slice(lo, hi + 1)
    return {
      id: `u${i + 1}`,
      coreId: `pc${i + 1}`,
      from: gs[0].from,
      to: gs[gs.length - 1].to,
      fromGroup: lo,
      toGroup: hi,
      groups: gs.map((g) => g.id),
      paras: gs.flatMap((g) => g.paras),
      radiusGroups: radius,
      process: core.process,
      processText: core.process.text,
    }
  })
}

function buildUnitStory(unitPlots) {
  if (!unitPlots.length) return { unitStoryCore: null, unitStory: null }
  const first = unitPlots[0]
  const last = unitPlots[unitPlots.length - 1]
  const before = first.process?.before ?? '—'
  const after = last.process?.after ?? '—'
  const direction = first.process?.direction ?? null
  const amplitude = unitPlots.length === 1
    ? first.process?.amplitude ?? null
    : (finite(first.process?.amplitude) && finite(last.process?.amplitude)
      ? Math.abs(num(last.process.amplitude) - num(first.process.amplitude))
      : null)
  const text = `从「${before}」到「${after}」` +
    (unitPlots.length === 1 ? '（单单元剧情升格）' : `（${unitPlots.length} 个单元剧情聚合）`) +
    (direction == null ? '（方向/幅度未测）' : `（${dirText(direction)}，幅度 ${fmt(amplitude)} 级）`)
  const core = {
    id: 'sc1',
    level: 'unitStoryCore',
    from: Math.min(...unitPlots.map((u) => u.from)),
    to: Math.max(...unitPlots.map((u) => u.to)),
    unitPlots: unitPlots.map((u) => u.id),
    process: {
      before, after, direction, amplitude,
      evidence: [
        ...(first.process?.evidence ?? []).slice(0, 1),
        ...(last.process?.evidence ?? []).slice(-1),
      ],
      text,
    },
    source: unitPlots.length === 1 ? '工具自推（单单元升格）' : '工具自推（聚合）',
    confidence: unitPlots.length === 1 ? '中' : '中',
  }
  const story = {
    id: 'us1',
    coreId: 'sc1',
    from: core.from,
    to: core.to,
    unitPlots: core.unitPlots,
    processText: text,
  }
  return { unitStoryCore: core, unitStory: story }
}

function buildWhole(unitStory, wholeStatus) {
  if (!unitStory) return { wholeCore: null, whole: null }
  const text = `${unitStory.process.text}（全文聚合）`
  const core = {
    id: 'wc1',
    level: 'wholeCore',
    from: unitStory.from,
    to: unitStory.to,
    process: { ...unitStory.process, text },
    source: '工具自推（聚合）',
    confidence: '中',
  }
  const whole = {
    id: 'whole',
    from: unitStory.from,
    to: unitStory.to,
    coreId: 'wc1',
    status: wholeStatus,
  }
  return { wholeCore: core, whole }
}

/**
 * @param {object} input
 * @param {{para:number,text:string}[]} input.bodyRows
 * @param {object[]} [input.chapters]
 * @param {number[][]|object[]} [input.groupDecl]
 * @param {object[]} [input.cardRows]
 * @param {object[]} [input.p1Rows]
 */
export function buildCoreTree({
  bodyRows = [],
  chapters = [],
  groupDecl = [],
  cardRows = [],
  p1Rows = [],
} = {}) {
  const paraCount = Math.max(1, bodyRows.length)
  const ch = normalizeChapters(chapters, paraCount)
  const img = imageGroups(cardRows, paraCount, ch.chapters)
  const gr = img ?? fallbackGroups(groupDecl, paraCount, ch.chapters)
  const values = groupValues(gr.groups, p1Rows)
  const event = dedupeCores(eventCores(cardRows, gr.groups, values, bodyRows, paraCount))
  const token = event.length ? [] : dedupeCores(tokenCores(gr.groups, values, bodyRows))
  const cores = event.length ? event : token
  const unitPlots = buildUnitPlots(cores, gr.groups)
  const { unitStoryCore, unitStory } = buildUnitStory(unitPlots)
  const coreStatus = cores.length ? '定' : '未测'
  const unitPlotStatus = unitPlots.length ? '定' : '未测'
  const unitStoryStatus = unitStoryCore ? '定' : '未测'
  const wholeStatus = unitStory && gr.status === '定' ? '定' : '未测'
  const { wholeCore, whole } = buildWhole(unitStoryCore, wholeStatus)
  const statuses = {
    chapterStatus: ch.status,
    groupStatus: gr.status,
    coreStatus,
    unitPlotStatus,
    unitStoryStatus,
    wholeStatus,
  }
  const allCores = [
    ...cores.map((c, i) => ({ ...c, id: `pc${i + 1}`, level: 'unitPlotCore' })),
    ...(unitStoryCore ? [unitStoryCore] : []),
    ...(wholeCore ? [wholeCore] : []),
  ]
  const failures = []
  for (const [key, status] of Object.entries(statuses)) {
    if (status !== '定') {
      failures.push({
        layer: 'L1',
        kind: 'unmeasured',
        subject: key.replace(/Status$/, ''),
        reason: key === 'chapterStatus' ? '没有章级标注或章级标注不可用；按段落群降级' : `${key} 未定`,
        blockedBy: null,
        anchor: null,
        whatToFix: key === 'chapterStatus' ? '补 chapters，或按段落群推断' : '补事件卡/群级 token/结构标注',
        whoJudges: 'DSH',
      })
    }
  }
  return {
    paraCount,
    chapters: ch.chapters,
    chapterStatus: ch.status,
    chapterSource: ch.source,
    chapterNotes: ch.notes,
    groups: gr.groups,
    groupStatus: gr.status,
    groupSource: gr.source,
    // L2 用：每个段落群的群值（token 均值）。这不是曲线对象，L1 不生成曲线。
    groupValues: values,
    strayParas: gr.stray ?? [],
    unitPlotCores: allCores.filter((c) => c.level === 'unitPlotCore'),
    unitPlots,
    unitStoryCores: unitStoryCore ? [unitStoryCore] : [],
    unitStories: unitStory ? [unitStory] : [],
    wholeCore,
    whole,
    coreStatus,
    unitPlotStatus,
    unitStoryStatus,
    wholeStatus,
    statuses,
    status: Object.values(statuses).every((s) => s === '定') ? '定' : '未测',
    failures,
    // 明确：L1 不产曲线。下面没有 curve/points/peaks/valleys。
  }
}
