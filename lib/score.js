/**
 * The orchestrator: read a piece, run every module, report what it could and
 * could not measure, and write the report an agent actually works from.
 *
 * 0.5.8：引擎是**十步流水线**（从大到细）：
 *   全局 → 抽线+炼卡 → 线关联+卡组网 → 线×卡（按位置）→ 找节点 →
 *   节点辐射段落群 → 段落群辐射剧情段 → 剧情段辐射单个完整故事 → 手法 → 文字
 *
 * 上层没定，下层的结论型读数不出口。最细的「文字」是原料，不是判断。
 */

import { resonance, experience, itemJudge } from './core.js'
import { itemCfg, itemScore } from './engine.js'
import * as atmosphere from './atmosphere.js'
import { paraGroups } from './link.js'
import * as description from './description.js'
import * as foreshadowing from './foreshadowing.js'
import * as language from './language.js'
import * as logic from './logic.js'
import * as theme from './theme.js'
import * as joke from './joke.js'
import * as link from './link.js'
import * as ending from './ending.js'
import { runPipeline, STEPS, DEVICE_LABELS, judgeDevices } from './pipeline.js'
import { judgeNarrative } from './narrative.js'
import { buildRecallList } from './recall.js'
import { collide } from './collide.js'
import { traceCards } from './trace.js'
import { judgeLyric } from './lyric.js'
import { judgePsych, KIND_TITLE } from './psych.js'
import { buildReaderExperience } from './title.js'
import { buildCoreExperience } from './core-experience.js'
import { estimateDepth } from './depth.js'
import { buildCoreTree } from './cores.js'
import { buildL2 } from './l2.js'
import { runChecks } from './checks.js'

const ITEMS = [
  {
    key: 'atmos', label: '氛围铺垫', module: atmosphere,
    subkeys: ['1-1', '1-2', '1-3', '1-4', '1-5'],
    note: '兴趣怎么起伏：落差、节奏、连贯、结构丰富度、配比',
  },
  { key: 'fubi', label: '伏笔', module: foreshadowing, note: '挖了什么坑、填了没有、期间铺垫几层' },
  { key: 'desc', label: '描写叙述', module: description, note: '情感落没落到具体的物上' },
  { key: 'lang', label: '语言文字', module: language, note: '字词句本身：段落长度、断句、具体化' },
  { key: 'logic', label: '逻辑', module: logic, note: '因、果、过程三段齐不齐，延伸有没有' },
  { key: 'theme', label: '暗线', module: theme, note: '藏起来的那条线有没有搭住明线（一半是标注人估的）' },
  { key: 'joke', label: '笑料与梗', module: joke, note: '笑点密度、位置、新鲜度' },
  { key: 'link', label: '衔接', module: link, note: '相邻段之间能不能连上' },
]

const BONUS_CAP = 20

/**
 * Collapse repeats of the same complaint.
 *
 * One defect can fire hundreds of times on a long piece: the 1091-paragraph test
 * produced 304 identical 「段N 前面 3 段全是铺垫」 lines, which filled the 12-line
 * 「哪里会掉队」 list and pushed every other finding out.
 */
export function collapseRepeats(list, keep = 2) {
  const groups = new Map()
  for (const h of list ?? []) {
    const key = `${h.item ?? ''}|${String(h.text ?? '').replace(/\d+/g, '#')}`
    const g = groups.get(key) ?? { all: [] }
    g.all.push(h)
    groups.set(key, g)
  }
  const out = []
  for (const g of groups.values()) {
    for (const h of g.all.slice(0, keep)) out.push(h)
    const rest = g.all.length - keep
    if (rest > 0) {
      const paras = g.all.slice(keep, keep + 6).map((h) => h.para).filter((p) => p != null)
      out.push({
        para: null,
        text: `同类还有 ${rest} 处` + (paras.length ? `（如段 ${paras.join('、')}）` : ''),
      })
    }
  }
  return out
}

/**
 * @param {object} input
 * @param {string} [input.title]
 * @param {{para:number,text:string}[]} input.bodyRows
 * @param {object[]} [input.p1Rows]
 * @param {object[]} [input.foreshadowingRows]
 * @param {object[]} [input.carrierRows]
 * @param {object[]} [input.logicRows]
 * @param {object} [input.themeDecl]
 * @param {object} [input.endingRow]
 * @param {object[]} [input.psychRows]
 * @param {object[]} [input.deviceRows]
 * @param {object[]} [input.cardRows]
 * @param {object[]} [input.lineRows]
 * @param {object} [input.engine]
 */
export function scorePiece({
  title = '',
  synopsis = '',
  answers = {},
  titleSignals = null,
  synopsisSignals = null,
  bodySignals = null,
  coreSignals = null,
  bodyRows = [],
  p1Rows = [],
  foreshadowingRows = [],
  carrierRows = [],
  logicRows = [],
  themeDecl = null,
  endingRow = null,
  groupDecl = [],
  psychRows = [],
  deviceRows = [],
  cardRows = [],
  lineRows = [],
  blocks = null,
  parasGranularity = null,
  annChains = [],
  annUnits = [],
  annUnitNotes = [],
  annLyrics = [],
  engine = null,
  chapters = [],
  depth = 'auto',
  capacity = null,
  goal = 'structure',
}) {
  const exp = experience(bodyRows)
  const depthInfo = estimateDepth({
    depth,
    goal,
    capacity: capacity ?? {},
    stats: {
      chars: bodyRows.reduce((a, b) => a + String(b.text ?? '').length, 0),
      paras: bodyRows.length,
      cards: (cardRows ?? []).length,
      lines: (lineRows ?? []).length,
      groups: (groupDecl ?? []).length || undefined,
    },
  })

  const byPara = new Map(bodyRows.map((b) => [b.para, b.text]))
  const merged = p1Rows.map((r) => ({ ...r, text: byPara.get(r.para) ?? '' }))
  const res = resonance(merged)

  const measured = []
  const unmeasured = []
  const hits = []
  const hints = []

  let atmosR = null
  let langR = null
  let linkR = null
  for (const item of ITEMS) {
    if (!bodyRows.length) {
      unmeasured.push({ label: item.label, reason: '没有正文' })
      continue
    }

    let r
    if (item.key === 'fubi') r = item.module.score(foreshadowingRows, bodyRows.length)
    else if (item.key === 'desc') r = item.module.score(carrierRows)
    else if (item.key === 'logic') r = item.module.score(logicRows)
    else if (item.key === 'theme') r = item.module.score(themeDecl, p1Rows)
    else if (item.key === 'atmos') { r = item.module.score(merged); atmosR = r }
    else if (item.key === 'joke') {
      const bodyChars = bodyRows.reduce((a, b) => a + String(b.text ?? '').length, 0)
      r = item.module.score(merged, {}, bodyChars)
    } else r = item.module.score(bodyRows)
    if (item.key === 'lang') langR = r
    if (item.key === 'link') linkR = r

    if (r.unmeasured) {
      unmeasured.push({ label: item.label, key: item.key, reason: r.unmeasured })
      continue
    }

    for (const h of r.hits ?? []) hits.push({ para: h.para, text: h.text, item: item.label })
    for (const h of r.hints ?? []) hints.push({ text: h, item: item.label })

    if (item.subkeys) {
      let got = 0
      let full = 0
      const parts = []
      for (const sk of item.subkeys) {
        const cfg = itemCfg(item.key, sk)
        if (!cfg) continue
        const sub = r.items?.[sk]
        if (!sub) continue
        const s = itemScore(cfg, sub.baseRate, sub.metrics, undefined, res.C)
        got += s.score
        full += Number(cfg.full ?? 0)
        parts.push(`${sk} ${Math.round(sub.baseRate * 100)}%`)
      }
      measured.push({
        key: item.key, label: item.label, full,
        got: Math.round(got * 100) / 100,
        baseRate: full ? got / full : 0,
        detail: r.detail ?? parts.join(' · '),
      })
      continue
    }

    const cfg = itemCfg(item.key)
    if (!cfg) {
      unmeasured.push({ label: item.label, reason: `配置里找不到 ${item.key}` })
      continue
    }
    const s = itemScore(cfg, r.baseRate, r.metrics, r.steps, res.C)
    measured.push({
      key: item.key, label: item.label,
      full: Number(cfg.full ?? cfg.deduct_full ?? 0),
      got: Math.round(s.score * 100) / 100,
      baseRate: r.baseRate,
      detail: r.detail ?? '',
      measures: r.measures,
    })
  }

  const rawTotal = Math.round(measured.reduce((a, x) => a + x.got, 0) * 100) / 100
  const measuredFull = Math.round(measured.reduce((a, x) => a + x.full, 0) * 100) / 100
  const total = Math.round(rawTotal * exp.R * 100) / 100
  const answerValue = (v) => (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v)
  const readerExperience = buildReaderExperience({
    title,
    synopsis,
    answers,
    titleSignals,
    synopsisSignals,
    bodySignals,
    body: {
      type: answerValue(answers?.genre) ?? null,
      // 质量和氛围档位由 DSH 读完分项/正文后给；本版不写死数值切点。
      qualityLevel: bodySignals?.qualityLevel ?? null,
      atmosphereLevel: bodySignals?.atmosphereLevel ?? null,
    },
  })
  const coreExperience = buildCoreExperience({ coreSignals })
  if (coreExperience.units.length) readerExperience.core = coreExperience

  let bonus = 0
  const bonusDetail = []
  if (endingRow) {
    const e = ending.score(endingRow, p1Rows)
    if (e.unmeasured) unmeasured.push({ label: '结尾', key: 'ending', reason: e.unmeasured })
    else {
      bonus = e.total
      bonusDetail.push(
        { label: '结尾·走向', got: e.trend, full: ending.W_TREND },
        {
          label: '结尾·形式',
          got: e.form,
          full: ending.W_FORM,
          note: e.form === 0 && e.formLabel === '直接终结'
            ? '「直接终结」拿不到形式分——只有「首尾相连」才有。这 0 分是有意的，不是漏算。'
            : undefined,
        },
      )
      for (const h of e.hints ?? []) hints.push({ text: h, item: '结尾' })
    }
  }
  if (foreshadowingRows.length) {
    const f = foreshadowing.score(foreshadowingRows, bodyRows.length)
    if (f.inner) {
      bonus += f.inner.got
      bonusDetail.push({ label: '长伏笔内外结合', got: f.inner.got, full: f.inner.full })
    }
  }

  // ── 角色读数（只报形式，不判好坏）──
  let roleRead = null
  {
    const nodes = atmosR?.counts?.bigParas ?? []
    if (nodes.length && bodyRows.length) {
      const raw = groupDecl.length
        ? groupDecl.map(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))
        : paraGroups(merged)
      const groups = []
      for (const g of raw) {
        if (g.length === 1 && groups.length) groups[groups.length - 1] = groups[groups.length - 1].concat(g)
        else groups.push(g.slice())
      }
      const carriersByPara = new Map()
      for (const c of carrierRows) {
        const p = Number(c.para)
        if (!carriersByPara.has(p)) carriersByPara.set(p, [])
        carriersByPara.get(p).push(c)
      }
      const anglesOf = (c) =>
        Array.isArray(c.angles) && c.angles.length
          ? c.angles.map((a) => `${c.chan}:${a}`)
          : [String(c.chan ?? '?')]
      const layersOf = (paras) => {
        const set = new Set()
        for (const p of paras) for (const c of carriersByPara.get(p) ?? []) for (const a of anglesOf(c)) set.add(a)
        return set.size
      }
      const carrierParas = new Set(carrierRows.map((c) => Number(c.para)))
      const nodeSet = new Set(nodes)
      const buckets = { 平常: [], 节点前铺垫: [], 节点: [] }
      for (const g of groups) {
        const inGroup = nodes.filter((n) => g.includes(n))
        if (inGroup.length) {
          const first = Math.min(...inGroup)
          const before = g.filter((p) => p < first)
          if (before.length) buckets.节点前铺垫.push(layersOf(before))
          buckets.节点.push(layersOf(g.filter((p) => Math.abs(p - first) <= 1)))
        } else {
          buckets.平常.push(layersOf(g))
        }
      }
      if (!groups.length) buckets.平常.push(layersOf(merged.map((r) => Number(r.para))))
      const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
      const inNode = nodes.filter((p) => carrierParas.has(p)).length
      const others = bodyRows.map((r) => Number(r.para)).filter((p) => !nodeSet.has(p))
      const hitOther = others.filter((p) => carrierParas.has(p)).length
      roleRead = {
        nodes, inNode, nodeTotal: nodes.length,
        hitOther, otherTotal: others.length,
        nodeRate: nodes.length ? inNode / nodes.length : 0,
        otherRate: others.length ? hitOther / others.length : 0,
        groups: groups.length,
        groupSource: groupDecl.length ? '标注' : '自动',
        layers: [
          { label: '平常环节（段落群）', n: buckets.平常.length, avg: avg(buckets.平常), anchor: '1 层（一个角度）', target: 1 },
          { label: '节点前的铺垫（同一段落群里）', n: buckets.节点前铺垫.length, avg: avg(buckets.节点前铺垫), anchor: '最多 3 层（选 1~2 种主力）', target: 3 },
          { label: '节点前后', n: buckets.节点.length, avg: avg(buckets.节点), anchor: '更多层（更多视角）', target: 3 },
        ],
      }
    }
  }

  // ── 十步流水线：从大到细 ──
  const pipeline = runPipeline({
    bodyRows, p1Rows, groupDecl, psychRows, cardRows, lineRows, deviceRows,
    foreshadowingRows, logicRows, res, exp,
    modules: { themeDecl, link: linkR, language: langR, linesDecl: lineRows },
  })
  // L1 核心树：只产核心树，不产曲线（曲线在 L2；这里不调用 curveFeatures）。
  const l1 = buildCoreTree({ bodyRows, chapters, groupDecl, cardRows, p1Rows })
  pipeline.coreTree = l1
  // L2：只吃 L1 核心树；曲线从核心过程 + L1 群值推，不重扫段落。
  const l2 = buildL2({ coreTree: l1 })
  pipeline.l2 = l2
  // P5~P8：只读 L1/L2；顺序 L8→L7→L6→L5；矛盾只报不改前层。
  const checksResult = runChecks({ coreTree: l1, l2 })
  pipeline.checks = checksResult
  const allFailures = [
    ...(l1.failures ?? []),
    ...(l2.failures ?? []),
    ...(checksResult.failures ?? []),
  ]
  const stepOf = (id) => pipeline.steps.find((s) => s.id === id)

  const psychJudge = judgePsych(psychRows, pipeline.positions, pipeline.psychCurve, pipeline.gates)
  const dev = judgeDevices({ nodes: pipeline.positions.nodes, deviceRows })
  // 叙事（剧情线的显化）：作者 2026-12-08 写完 1.2 后落地，只出读数、不进分。
  const narrative = judgeNarrative({
    chains: annChains,
    hooks: foreshadowingRows,
    arcs: pipeline.positions?.arcs ?? [],
    cards: pipeline.positions?.cards ?? [],
    nodes: pipeline.positions?.nodes ?? [],
    units: annUnits,
  })
  // 回看清单（选择性回看）：单元精读时该翻哪几页
  const recallList = buildRecallList({
    units: annUnits,
    cards: pipeline.positions?.cards ?? [],
    hooks: foreshadowingRows,
  })
  // 碰撞表（跨维度只报冲突）
  const collideLines = pipeline.positions?.lines?.length
    ? pipeline.positions.lines
    : (pipeline.steps.find((st) => st.id === 'extract')?.list ?? [])
  const collisions = collide({
    lines: collideLines,
    psych: (psychJudge?.readings ?? []).filter((r) => r.para != null).map((r) => ({ ...r, para: r.para })),
    nodes: pipeline.positions?.nodes ?? [],
    paraCount: bodyRows.length,
  })
  // 卡组延伸链：相邻状态有没有共同要素
  const cardTrace = traceCards({
    cards: pipeline.positions?.cards ?? [],
    nodes: pipeline.positions?.nodes ?? [],
  })
  // 抒情：只报事实，三档留给阅读体验
  const lyricJudge = judgeLyric({
    lyrics: annLyrics,
    nodes: pipeline.positions?.nodes ?? [],
    arcs: pipeline.positions?.arcs ?? [],
    units: annUnits,
    cards: pipeline.positions?.cards ?? [],
    atmos: (pipeline.steps.find((st) => st.id === 'extract')?.list ?? []).find((l) => l.id === 'line-atmos') ?? {},
    paraCount: bodyRows.length,
  })
  const deviceStep = stepOf('devices')
  deviceStep.psych = psychJudge
  deviceStep.devices = dev.readings
  deviceStep.nodes = pipeline.positions.nodes
  deviceStep.narrative = narrative
  deviceStep.lyric = lyricJudge
  deviceStep.deviceWarnings = pipeline.gates.nodes === '定' ? dev.warnings : []

  const readings = ['extract', 'network', 'cross', 'devices', 'text']
    .flatMap((id) => stepOf(id)?.readings ?? [])
    .concat(narrative.readings)

  // ③ 长篇或分块时，JSON 走索引模式：只给 id / 位置 / 档位，不给全量 states——
  // 否则 48 万字的文章会吐 120 万字符的 JSON（实测）。
  const compactJson = Boolean(blocks && blocks.length) || (bodyRows.reduce((a, b) => a + String(b.text ?? '').length, 0) >= 100000)
  const structured = buildStructured({
    title, bodyRows, p1Rows, pipeline, readings,
    total, measuredFull, bonus, measured, unmeasured, res, exp, engine,
    psychJudge, compact: compactJson, depthInfo, l1, l2, checksResult, failures: allFailures,
    readerExperience,
  })

  const fullReport = renderReport({
    title, measured, unmeasured, hits, hints, res, exp,
    total, measuredFull, bonus, bonusDetail, roleRead,
    pipeline, psychJudge, readings, structured, parasGranularity,
    annUnits, annUnitNotes, recallList, collisions, cardTrace,
    readerExperience,
  })
  const report = filterBlocks(fullReport, blocks)

  return {
    title, measured, unmeasured, hits, hints,
    resonance: res, experience: exp,
    total, measuredFull, bonus, bonusDetail, report,
    depth: depthInfo,
    l1,
    l2,
    checks: checksResult,
    failures: allFailures,
    pipeline,
    psych: psychJudge,
    readings,
    readerExperience,
    json: structured,
  }
}

/**
 * 结构化读数：带位置锚点的 JSON（给 Router / Worker 用）。
 */
function buildStructured({
  title, bodyRows, p1Rows, pipeline, readings,
  total, measuredFull, bonus, measured, unmeasured, res, exp, engine, psychJudge, compact = false, depthInfo = null, l1 = null, l2 = null, checksResult = null, failures = [], readerExperience = null,
}) {
  const chars = (bodyRows ?? []).reduce((a, b) => a + String(b.text ?? '').length, 0)
  const pos = pipeline.positions
  const l1Chapters = l1?.chapters ?? []
  const l1Groups = l1?.groups ?? pos.groups ?? []
  const l1UnitPlots = l1?.unitPlots ?? []
  const l1UnitStories = l1?.unitStories ?? []
  const l1Cores = [
    ...(l1?.unitPlotCores ?? []),
    ...(l1?.unitStoryCores ?? []),
    ...(l1?.wholeCore ? [l1.wholeCore] : []),
  ]
  const l2Nodes = l2?.nodes ?? pos.nodes ?? []
  const l2Radiations = l2?.nodeRadiations ?? []
  const l2Lines = l2?.fluctuationLines ?? []
  const coreOfPara = (para) => {
    if (para == null) return null
    const hit = l1Cores.find((c) => {
      if (Array.isArray(c.paras)) return para >= c.paras[0] && para <= c.paras[1]
      return Number.isFinite(Number(c.from)) && Number.isFinite(Number(c.to)) && para >= Number(c.from) && para <= Number(c.to)
    })
    return hit?.id ?? null
  }
  const anchor = (r) => {
    const a = r.anchor ?? {}
    const para = a.para ?? (Array.isArray(a.range) ? a.range[0] : null)
    const chapter = (para != null ? (l1Chapters.find((c) => para >= c.from && para <= c.to)?.id ?? null) : null) ?? a.chapter ?? null
    const group = (para != null ? (l1Groups.find((g) => para >= g.from && para <= g.to)?.id ?? null) : null) ?? a.group ?? null
    const unitPlot = (para != null ? (l1UnitPlots.find((u) => para >= u.from && para <= u.to)?.id ?? null) : null) ?? a.unitPlot ?? a.arc ?? null
    const unitStory = (para != null ? (l1UnitStories.find((u) => para >= u.from && para <= u.to)?.id ?? null) : null) ?? a.unitStory ?? null
    const whole = l1?.whole?.id ?? a.whole ?? (bodyRows.length ? 'whole' : null)
    const core = (para != null ? coreOfPara(para) : null) ?? a.core ?? null
    const node = (para != null ? ((l2Nodes.find((n) => n.para === para) ?? l2Nodes.find((n) => Math.abs(n.para - para) <= 2))?.id ?? null) : null) ?? a.node ?? null
    return {
      paras: Array.isArray(a.range) ? a.range : para != null ? [para, para] : null,
      para: para ?? null,
      chapter,
      group,
      unitPlot,
      unitStory,
      whole,
      core,
      node,
      // 旧名只做别名，不再作为主字段。
      aliases: { arc: unitPlot, story: a.story ?? whole },
    }
  }

  return {
    depth: depthInfo,
    readerExperience,
    missing: readerExperience?.missing ?? [],
    followUp: readerExperience?.followUp ?? [],
    l1,
    l2,
    checks: checksResult?.checks ?? [],
    verification: checksResult,
    failures: failures ?? [],
    engine: {
      version: engine?.version ?? '?',
      loadedAt: engine?.loadedAt ? new Date(engine.loadedAt).toISOString() : null,
      pure: true,
    },
    input: {
      title: title || '',
      paras: bodyRows.length,
      chars,
      annotated: (p1Rows ?? []).length > 0,
      granularity: pipeline.positions ? (pipeline.parasGranularity ?? null) : null,
      cards: pos.cards.length,
    },
    steps: pipeline.steps.map((s) => ({
      id: s.id, no: s.no, name: s.name, status: s.status, why: s.why ?? null,
    })),
    anchors: compact ? {
      paras: `1..${bodyRows.length}`,
      mode: '索引（长篇/分块时只给位置与档位，完整数据按块取）',
      aliases: { arc: 'unitPlots', story: 'whole' },
      counts: {
        cards: pos.cards.length, lines: pos.lines.length, nodes: l2Nodes.length,
        groups: l1Groups.length, unitPlots: l1UnitPlots.length,
        unitStories: l1UnitStories.length, cores: l1Cores.length,
      },
      cards: pos.cards.map((c) => ({ id: c.id, kind: c.kind, name: c.name, states: c.entries.length, changes: c.changes.length })),
      lines: pos.lines.map((l) => ({ id: l.id, name: l.name, status: l.status, whole: l.abstraction?.whole ?? null })),
    } : {
      paras: `1..${bodyRows.length}`,
      aliases: { arc: 'unitPlots', story: 'whole' },
      chapters: l1Chapters.map((c) => ({
        id: c.id, paras: [c.from, c.to], summary: c.summary, startsUnit: c.startsUnit, endsUnit: c.endsUnit, flashback: c.flashback,
      })),
      groups: l1Groups.map((g) => ({
        id: g.id, paras: [g.from, g.to], images: g.imageIds ?? [], imageNames: g.imageNames ?? [],
        chapters: g.chapterIds ?? [], crossChapter: Boolean(g.crossChapter), source: g.primaryImage ? '意象卡' : (l1?.groupSource ?? '标注/默认'),
      })),
      cores: l1Cores.map((c) => ({
        id: c.id, level: c.level, paras: Array.isArray(c.paras) ? c.paras : [c.from, c.to],
        groups: c.groups ?? c.unitPlots ?? [], process: c.process, source: c.source, confidence: c.confidence,
      })),
      unitPlots: l1UnitPlots.map((u) => ({
        id: u.id, core: u.coreId, paras: [u.from, u.to], groups: u.groups, radiusGroups: u.radiusGroups,
      })),
      unitStories: l1UnitStories.map((u) => ({
        id: u.id, core: u.coreId, paras: [u.from, u.to], unitPlots: u.unitPlots,
      })),
      whole: l1?.whole ? {
        id: l1.whole.id, paras: [l1.whole.from, l1.whole.to], core: l1.whole.coreId, status: l1.whole.status,
      } : null,
      nodes: l2Nodes.map((n) => ({
        id: n.id, para: n.para, group: n.groupId, unitPlot: n.unitPlotId, core: n.coreId,
        kind: n.kind, value: n.v, weight: n.weight, belongsTo: n.belongsTo, anchor: n.anchor,
      })),
      nodeRadiations: l2Radiations.map((r) => ({
        node: r.nodeId, core: r.coreId, unitPlot: r.unitPlotId,
        groups: r.groups, paras: [r.fromPara, r.toPara], radiusGroups: r.radiusGroups,
      })),
      fluctuationLines: l2Lines.map((l) => ({
        id: l.id, core: l.coreId, unitPlot: l.unitPlotId, source: l.source, derivedFrom: l.derivedFrom,
        sampling: l.sampling, points: l.points, pointsDense: l.pointsDense?.length ?? 0, anchors: l.anchors,
      })),
      cards: pos.cards.map((c) => ({
        id: c.id, kind: c.kind, name: c.name,
        establishedAt: c.establishedAt, lastFillAt: c.lastFillAt,
        // 卡组：带时间戳的状态序列（作者 2026-12-01）
        states: c.entries.map((e) => ({ para: e.para, state: e.note })),
        changes: (c.changes ?? []).map((ch) => ({ at: ch.to.para, from: ch.from.note, to: ch.to.note })),
        breaks: c.breaks.length,
        links: (c.links ?? []).map((k) => ({ to: k.to, kind: k.kind })),
      })),
      lines: pos.lines.map((l) => ({
        id: l.id, name: l.name, kind: l.kind, status: l.status,
        whole: l.abstraction?.whole ?? null,
        turns: (l.abstraction?.turns ?? []).map((t) => ({ para: t.para, dir: t.dir })),
        points: l.points.length,
        pointsDense: l.pointsDense?.length ?? 0,
        calibration: l.calibration
          ? { points: l.calibration.points, agree: l.calibration.agree, oppose: l.calibration.oppose, flat: l.calibration.flat }
          : null,
        features: l.features
          ? {
            slope: round(l.features.slope), drift: round(l.features.drift),
            mono: round(l.features.mono), plateau: l.features.plateau,
            peaks: l.features.peaks.length, valleys: l.features.valleys.length,
          }
          : null,
      })),
    },
    readings: (readings ?? []).map((r) => (compact ? {
      step: r.step, id: r.id, name: r.name, level: r.level ?? null, gated: Boolean(r.gated),
    } : {
      step: r.step,
      id: r.id,
      name: r.name,
      anchor: anchor(r),
      value: r.value ?? null,
      level: r.level ?? null,
      gated: Boolean(r.gated),
      basis: r.basis ?? null,
    })),
    warnings: [
      ...((pipeline.steps.find((s) => s.id === 'cross')?.warnings ?? []).map((w) => (typeof w === 'string' ? w : w.text + '（签名 ' + w.sig + '）'))),
      ...(pipeline.steps.find((s) => s.id === 'devices')?.deviceWarnings ?? []),
      ...(psychJudge?.warnings ?? []),
    ],
    scores: {
      total: round(total),
      full: round(measuredFull),
      bonus: round(bonus),
      resonance: res?.measured === false ? null : { C: round(res.C), factor: round(res.factor) },
      experience: exp?.R != null ? { R: round(exp.R) } : null,
      items: (measured ?? []).map((m) => ({
        key: m.key, label: m.label, got: round(m.got), full: round(m.full), detail: m.detail,
      })),
      unmeasured: (unmeasured ?? []).map((u) => ({ key: u.key ?? null, label: u.label, reason: u.reason })),
    },
  }
}

const round = (x, d = 2) => (Number.isFinite(Number(x)) ? Math.round(Number(x) * 10 ** d) / 10 ** d : null)

/**
 * 长篇报告的「目录 + 分块」：只取要看的几块（作者 2026-12-03 的混合专家思路）。
 * 永远保留：总分 / 分项 / 未测项 / 怎么跟他说 / 结构化读数。
 */
const ALWAYS = [
  '失败与待改进', '三行摘要', '总分', '额外加分', '分项', '共鸣', '判定顺序',
  '阅读体验', '哪里会掉队', '要改但没扣分', '未测项', '怎么跟他说', '结构化读数', '目录',
]
// 报告层级用 L1~L10；创作端（TS）用 T1~T10，两套并排时不会混。
const CIRCLED = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10']

function filterBlocks(text, blocks) {
  const list = Array.isArray(blocks) ? blocks : String(blocks ?? '').split(/[,，\s]+/).filter(Boolean)
  if (!list.length) return text
  const want = new Set(list.map((b) => CIRCLED[Number(b) - 1]).filter(Boolean))
  const parts = text.split(/(?=^## )/m)
  return parts.filter((part) => {
    const head = part.split('\n')[0].replace(/^## /, '').trim()
    if (ALWAYS.some((a) => head.startsWith(a))) return true
    return [...want].some((c) => head.startsWith(c))
  }).join('')
}

const oneLine = (s, n = 80) => {
  const t = String(s ?? '').replace(/\n/g, ' ')
  const first = t.split('。')[0]
  return first.length > n ? `${first.slice(0, n)}…` : first
}

const KIND_CN = {
  contradiction: '矛盾', gate: '闸门', unchecked: '未核', unmeasured: '未测', capacity: '容量', 'capacity-mismatch': '容量不符',
}

function topThree(failures, checks) {
  const rank = { contradiction: 0, gate: 1, unchecked: 2, unmeasured: 3 }
  const fs = [...(failures ?? [])].sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9))
  if (fs.length) return fs.slice(0, 3).map((f) => `${f.layer} ${f.subject}（${KIND_CN[f.kind] ?? f.kind}）：${oneLine(f.reason, 40)}`)
  const cs = [...(checks ?? [])]
  const bad = cs.filter((c) => c.verdict !== '一致')
  const rows = []
  for (const c of (bad.length ? bad : cs)) {
    if (rows.some((x) => x.layer === c.layer)) continue
    rows.push(c)
    if (rows.length === 3) break
  }
  if (rows.length < 3) for (const c of cs) {
    if (rows.includes(c)) continue
    rows.push(c)
    if (rows.length === 3) break
  }
  if (rows.length) return rows.map((c) => `${c.layer} ${c.subject.id}（${c.verdict}）：${oneLine(c.upper?.claim, 40)}`)
  return ['核心树/节点还没跑', '核验还没跑', '看下面的失败清单']
}

function pushFailures(p, failures) {
  p('## 失败与待改进（先看这里）', '')
  const list = failures ?? []
  if (!list.length) {
    p('> 没有失败项。档位主动跳过的层记在「三行摘要」，不算失败。')
    p('')
    return
  }
  p('| # | 层 | 对象 | 类型 | 为什么 | 要改什么 |')
  p('|---|---|---|---|---|---|')
  list.slice(0, 12).forEach((f, i) => {
    p(`| ${i + 1} | ${f.layer} | ${f.subject} | ${KIND_CN[f.kind] ?? f.kind} | ${oneLine(f.reason, 70)} | ${oneLine(f.whatToFix, 60)} |`)
  })
  if (list.length > 12) p(`\n> 共 ${list.length} 条，上表只列前 12 条。`)
  p('')
}

function pushSummary(p, x, l1, l2, failures, verification, depth) {
  p('## 三行摘要', '')
  const scale = l1 ? `${l1.paraCount} 段` : `${x.exp.n} 段`
  const structure = l1
    ? `章 ${l1.chapters.length} / 段落群 ${l1.groups.length} / 单元剧情 ${l1.unitPlots.length} / 单元故事 ${l1.unitStories.length} / 全文 ${l1.wholeCore ? 1 : 0}`
    : '核心树未跑'
  p(`- 规模与深度：${scale}；**${depth?.depth ?? '—'}**；${structure}。`)
  const top = topThree(failures, verification?.checks)
  p(`- 最该看：① ${top[0]}；② ${top[1]}；③ ${top[2]}。`)
  const st = verification?.statuses ?? {}
  const cks = verification?.checks ?? []
  const contra = cks.filter((c) => c.verdict === '矛盾').length
  const un = cks.filter((c) => c.verdict === '未核').length
  p(`- 核验结论：${['L8', 'L7', 'L6', 'L5'].map((l) => `${l} ${st[l] ?? '未测'}`).join(' · ')}；失败 ${failures.length} 条，矛盾 ${contra} 条，未核 ${un} 条。`)
  p('')
}

function pushReaderExperience(p, re) {
  if (!re) return
  const cell = (s) => {
    if (!s) return '—'
    if (!s.level || s.level === '未测') return '未测'
    return `${s.level}${s.direction ? `(${s.direction})` : ''}`
  }
  for (const [key, label] of [['title', '标题'], ['synopsis', '简介']]) {
    const obj = re[key]
    if (!obj?.rows?.length) continue
    p(`## 阅读体验·${label}（分档，不是分数）`, '')
    p('| 维度 | 标题侧 | 文章侧 | 置信 |')
    p('|---|---|---|---|')
    for (const r of obj.rows) {
      p(`| ${r.label} | ${cell(r.titleSide)} | ${r.articleSide ? cell(r.articleSide) : '—'} | ${r.titleSide?.confidence ?? '—'}${r.articleSide ? '/' + (r.articleSide.confidence ?? '—') : ''} |`)
    }
    p('')
    p('> 分档是给 DSH 的数据；完整证据/锚点/理由在 JSON。标题质量是未来读者端乘子的因素之一，本版不单独折算。')
    if (re.action) {
      p(`> **行动方向**：${re.action.direction}`)
      p(`> **边界**：${re.action.boundary.join('；')}。`)
    }
    if (re.missing?.length) p(`> **待补**：${re.missing.join('、')}（未测不等于没问题）。`)
    if (re.followUp?.length) p(`> **建议补问**：${re.followUp.map((x) => x.id).join('、')}。`)
    p('')
  }
  if (re.core?.units?.length) {
    for (const u of re.core.units) {
      p(`## 阅读体验·核心${u.unit ? `·${u.unit}` : ''}（分档，不是分数）`, '')
      p('| 维度 | 档位 | 为什么 |')
      p('|---|---|---|')
      for (const r of u.rows) p(`| ${r.label} | ${r.level || '未测'} | ${r.why || ''} |`)
      p('')
      if (u.missing?.length) p(`> **待补**：${u.missing.join('、')}（未测不等于没问题）。`)
      if (u.followUp?.length) p(`> **建议补问**：${u.followUp.map((x) => x.id).join('、')}。`)
      p('')
    }
    if (re.core.action) {
      p(`> **行动方向**：${re.core.action.direction}`)
      p(`> **边界**：${re.core.action.boundary.join('；')}。`)
      p('')
    }
  }
}

function pushL1(p, l1, gran = null) {
  p('## L1 全文（推出来的）', '')
  if (!l1) { p('> 本次档位未跑 L1 核心树。'); p(''); return }
  p(`> ${l1.paraCount} 段；章 ${l1.chapters.length} / 段落群 ${l1.groups.length} / 单元剧情 ${l1.unitPlots.length} / 单元故事 ${l1.unitStories.length} / 全文 ${l1.wholeCore ? 1 : 0}；状态 **${l1.status}**。`)
  p('> 曲线不在这里：L1 只产核心树，曲线在 L2。')
  if (gran) p(`> 标注粒度：**${gran}**${gran === '章级（初读）' ? '（每章一个 token，章首尾是人为切开的、跨章处会断；只用于第一次初读定位）' : ''}。`)
  p('')
  p('| 层级 | id | 段 | 群/单元 | 变化过程（一句话） | 父级 | 来源 | 置信 |')
  p('|---|---|---|---|---|---|---|---|')
  for (const c of l1.unitPlotCores) {
    const unit = l1.unitPlots.find((u) => u.coreId === c.id)
    p(`| 单元剧情 | ${c.id} | ${c.from}–${c.to} | ${(c.groups ?? []).join(' ')} | ${oneLine(c.process?.text, 70)} | ${unit?.id ?? '—'} | ${c.source ?? '—'} | ${c.confidence ?? '—'} |`)
  }
  for (const c of l1.unitStoryCores) {
    p(`| 单元故事 | ${c.id} | ${c.from}–${c.to} | ${(c.unitPlots ?? []).join(' ')} | ${oneLine(c.process?.text, 70)} | ${l1.whole?.id ?? '全文'} | ${c.source ?? '—'} | ${c.confidence ?? '—'} |`)
  }
  if (l1.wholeCore) p(`| 全文 | ${l1.wholeCore.id} | ${l1.wholeCore.from}–${l1.wholeCore.to} | — | ${oneLine(l1.wholeCore.process?.text, 70)} | — | ${l1.wholeCore.source ?? '—'} | ${l1.wholeCore.confidence ?? '—'} |`)
  p('')
  p('| 段落群 | 段 | 意象 | 章 | 切法 |')
  p('|---|---|---|---|---|')
  for (const g of l1.groups) {
    p(`| ${g.id} | ${g.from}–${g.to} | ${(g.imageNames ?? []).join('、') || '—'} | ${(g.chapterIds ?? []).join(' ') || '—'} | ${g.primaryImage ? '意象卡' : (l1.groupSource ?? '标注/默认')} |`)
  }
  p('')
  p('| 章 | 段 | 摘要 | 标记 |')
  p('|---|---|---|---|')
  for (const c of l1.chapters) {
    p(`| ${c.id} | ${c.from}–${c.to} | ${oneLine(c.summary || '—', 40)} | ${c.flashback ? '倒叙/插叙' : [c.startsUnit ? '起始' : '', c.endsUnit ? '结束' : ''].filter(Boolean).join('/') || '—'} |`)
  }
  p('')
}

function pushL2(p, l2, pipeline = null) {
  p('### 曲线（从 L1 核心过程推，不重扫段落）', '')
  const lines = l2?.fluctuationLines ?? []
  if (!lines.length) {
    p('> 没有核心局部线，曲线未测。')
    p('')
  } else {
    p('| 线 | 核心 | 单元剧情 | 采样 | 点数 | 锚 | 来源 |')
    p('|---|---|---|---|---|---|---|')
    for (const l of lines) {
      p(`| ${l.id} | ${l.coreId} | ${l.unitPlotId ?? '—'} | ${l.sampling ?? '—'} | ${l.points.length} | ${oneLine(`${l.anchors?.before ?? '—'} → ${l.anchors?.after ?? '—'}`, 40)} | ${oneLine(l.source, 46)} |`)
    }
    p('')
    p(`> \`extract.curve\`：${l2.extract?.curve?.status ?? '未测'}（${l2.extract?.curve?.source ?? '—'}）。`)
    p('')
  }
  p('### 节点归属（不是只报段号）', '')
  const nodes = l2?.nodes ?? []
  if (!nodes.length) {
    p('> 没有节点。')
    p('')
  } else {
    p('| 节点 | 段 | 群 | 所属单元剧情 | 所属核心 | 类型 | v |')
    p('|---|---|---|---|---|---|---|')
    for (const n of nodes) {
      p(`| ${n.id} | ${n.para} | ${n.groupId ?? '—'} | ${n.unitPlotId ?? '—'} | ${n.coreId ?? '—'} | ${n.kind} | ${Number.isFinite(Number(n.v)) ? Number(n.v).toFixed(2) : '—'} |`)
    }
    p('')
  }
  if (l2?.nodeRadiations?.length) {
    p('> 节点辐射：' + l2.nodeRadiations.map((r) => `${r.nodeId}→${(r.groups ?? []).join('/')}`).join('；') + '。')
    p('')
  }
  const cards = pipeline?.positions?.cards ?? []
  if (cards.some((c) => !['角色', '背景', '设定', '事件', '伏笔', '关系', '道具', '意象', '环境', '世界背景'].includes(c.kind))) {
    p('> 线/卡是开放集合：未知卡类型照常进报告，只是没有专门判据。')
    p('')
  }
  const broken = cards.filter((c) => (c.breaks ?? []).length)
  if (broken.length) {
    p('**预警（和底账对不上）**', '')
    for (const c of broken) {
      p(`- ${c.kind}卡「${c.name}」：` + c.breaks.map((b) => `段 ${b.para}${b.why ? ` ${b.why}` : ''}`).join('；') + '。')
    }
    p('')
  }
  const arcNotes = pipeline?.steps?.find((s) => s.id === 'arcs')?.notes ?? []
  const fubiNotes = arcNotes.filter((n) => n.includes('伏笔')).map((n) => n.replace(/剧情段/g, '单元剧情'))
  if (fubiNotes.length) {
    p('**伏笔落点（按单元剧情）**', '')
    for (const n of fubiNotes) p(`- ${n}`)
    p('')
  }
}

function pushCheckTotal(p, verification) {
  p('### 跨层核验总表（L8→L5）', '')
  const cs = verification?.checks ?? []
  if (!cs.length) {
    p('> 没有核验结果；看失败清单里的闸门/未测。')
    p('')
    return
  }
  p('| 层 | 对象 | 上层说 | 下层读到 | 差在哪 | 判定 | 置信 |')
  p('|---|---|---|---|---|---|---|')
  for (const c of cs) {
    p(`| ${c.layer} | ${c.subject.kind} ${c.subject.id} | ${oneLine(c.upper?.claim, 44)} | ${oneLine(c.lower?.claim, 44)} | ${oneLine(c.diff?.why, 40) || '—'} | ${c.verdict} | ${c.confidence?.level ?? '—'} |`)
  }
  p('')
}

function pushCheckLayer(p, layer, verification) {
  const title = { L5: '节点核验', L6: '段落群核验', L7: '单元剧情核验', L8: '单元故事核验（含全文闭合）' }[layer]
  p(`## ${layer} ${title}`, '')
  const status = verification?.statuses?.[layer] ?? '未测'
  const gate = verification?.gates?.[layer]
  const rows = (verification?.checks ?? []).filter((c) => c.layer === layer)
  const gateS = gate?.blockedBy ? `；gate.blockedBy=${gate.blockedBy}（${gate.why ?? '上层不是定'}）` : ''
  const tableWhere = layer === 'L5' ? '下面' : '上面'
  p(`> 状态：**${status}**${gateS}；${rows.length} 条 check（一致 ${rows.filter((c) => c.verdict === '一致').length} / 矛盾 ${rows.filter((c) => c.verdict === '矛盾').length} / 未核 ${rows.filter((c) => c.verdict === '未核').length}）。明细见${tableWhere}的核验总表；失败见开头「失败与待改进」。`)
  p('')
  if (layer === 'L5') pushCheckTotal(p, verification)
}

/** L9 旧模块自带的 nX · gY · aZ 局部标号，按段号换成新七级里的 node/段落群/单元剧情。 */
function normalizeLegacyAnchors(text, l1, l2) {
  if (!text || !l1 || !l2) return text
  return text.split('\n').map((line) => {
    const para = Number((line.match(/段\s*(\d+)/) ?? [])[1])
    if (!para) return line
    return line.replace(/（(n\d+)\s*·\s*(g\d+)\s*·\s*(a\d+)）/g, (_m, oldNode, oldGroup, oldArc) => {
      const group = l1.groups.find((g) => para >= g.from && para <= g.to)?.id ?? oldGroup
      const unit = l1.unitPlots.find((u) => para >= u.from && para <= u.to)?.id ?? oldArc
      const node = (l2.nodes.find((n) => n.para === para) ?? l2.nodes.find((n) => Math.abs(n.para - para) <= 2))?.id ?? oldNode
      return `（${node} · ${group} · ${unit}）`
    })
  }).join('\n')
}


function renderReport(x) {
  const collisions = x.collisions ?? []
  const cardTrace = x.cardTrace ?? []
  const gran = x.parasGranularity
  const L = []
  const p = (...s) => L.push(...s)
  const steps = x.pipeline.steps
  const step = (id) => steps.find((s) => s.id === id)
  const short = (s, n = 70) => {
    const t = String(s ?? '').replace(/\n/g, ' ')
    const first = t.split('。')[0]
    return first.length > n ? `${first.slice(0, n)}…` : first
  }
  const structured = x.structured ?? {}
  const l1 = structured.l1 ?? null
  const l2 = structured.l2 ?? null
  const verification = structured.verification ?? null
  const failures = structured.failures ?? []
  const depth = structured.depth ?? null

  p(`# ${x.title || '（未命名）'} · 雷达读数`, '')
  p('> 这份报告是给 DSH 的数据包，不是给用户看的。')
  p('> **段号以正文第一段为 1**；标题行、文末附言、空行都不计入。')
  p('> 0.5.15 起层级只认 **全文 → 单元故事 → 单元剧情 → 段落群**；曲线只在 L2。', '', '---', '')

  // ── 第一屏：失败 + 三行摘要（不许先给分项表） ──
  pushFailures(p, failures)
  pushSummary(p, x, l1, l2, failures, verification, depth)
  pushReaderExperience(p, x.readerExperience ?? structured.readerExperience)

  // ── 全局结论（一行读完，不展开表格） ──
  p('## 总分', '')
  p(`**${x.total.toFixed(2)} / ${x.measuredFull.toFixed(2)}**。`)
  if (x.exp.R < 0.999) p(`> 阅读体验系数 **×${x.exp.R.toFixed(3)}**：${x.exp.n} 段 / ${x.exp.chars} 字，平均 ${Math.round(x.exp.avg)} 字一段，最长 ${x.exp.longest} 字。`)
  p('')

  if (x.bonusDetail.length) {
    p('## 额外加分', '')
    p(`${x.bonus >= 0 ? '+' : ''}${x.bonus.toFixed(2)} / ${BONUS_CAP}（不能相加）。`)
    const zeroNote = x.bonusDetail.find((b) => b.got === 0 && b.note)
    if (zeroNote) p(`> 「${zeroNote.label}」${zeroNote.note}`)
    const hasLongHook = x.bonusDetail.some((b) => b.label.includes('长伏笔'))
    if (!hasLongHook) p('> 这篇能拿到的加分上限是 **10 / 20**：「长伏笔内外结合」那 6 分需要一条跨度 ≥ 全文段数 40% 的伏笔——项没开，不是写得没亮点。')
    p('')
  }

  p('## 分项', '')
  p(x.measured.map((m) => `${m.label} ${m.got.toFixed(2)}/${m.full}（${m.full ? Math.round((m.got / m.full) * 100) : 0}%）`).join(' · '))
  p('')

  if (x.res.measured === false) {
    p('## 共鸣 —— 没测', '')
    p(`> ${x.res.why}，所以共鸣不打折（×1.00）；这不是「共鸣满分」，是「没看过」。`)
    p('')
  } else {
    p(`## 共鸣 ${x.res.C.toFixed(2)}`, '')
    p(`> 过程 ${x.res.P.toFixed(2)} · 维度 ${x.res.kinds} 类 · 均衡 ${x.res.B.toFixed(2)}；本报告每项已按 **×${x.res.factor.toFixed(2)}** 折算。`)
    p('')
  }

  // ── 判定顺序 ──
  p('## 判定顺序（十步，从大到细）', '')
  p('> 十步 L1→L10；上层不是 `定`，下层直接 `未测` + `gate.blockedBy`，并进失败清单。')
  p('')
  p('| 层 | 状态 |')
  p('|---|---|')
  for (const s of steps) {
    let status = s.status
    let why = s.why
    if (s.no === 1) { status = l1?.status ?? '未测'; why = status === '定' ? null : (l1?.failures?.[0]?.reason ?? 'L1 核心树未定') }
    else if (s.no === 2) { status = l2?.status ?? '未测'; why = status === '定' ? null : (l2?.failures?.[0]?.reason ?? 'L2 节点/曲线未定') }
    else if (s.no >= 5 && s.no <= 8) {
      const key = `L${s.no}`
      status = verification?.statuses?.[key] ?? '未测'
      why = verification?.gates?.[key]?.why ?? (status === '定' ? null : '核验未完成')
    }
    const st = status === '定' ? '**定**' : `**${status}**${why ? `：${oneLine(why, 60)}` : ''}`
    p(`| L${s.no} ${s.name} | ${st} |`)
  }
  p('')

  // ── 目录（长篇才出）：只取要看的块，不必读全 ──
  const scale = steps.find((st) => st.id === 'whole')?.scale ?? {}
  const isLong = (scale.chars ?? 0) >= 10000 || (scale.paras ?? 0) >= 40
  if (isLong) {
    p('## 目录（按需取，不必读全）', '')
    p('> 这篇 ' + scale.paras + ' 段 / ' + scale.chars + ' 字，报告是分块的：**只取要看的块**——' +
      '调 lt_score 时传 blocks: ["5","7"] 这种块号，就只出那几块。')
    p('')
    p('| 块 | 这一块 |')
    p('|---|---|')
    for (const st of steps) {
      p('| ' + st.no + ' | ' + CIRCLED[st.no - 1] + ' ' + st.name + ' |')
    }
    p('')
    p('> 块号就是上面的 1~10；不传 blocks 就是全量。')
    p('')
  }
  // ── ① 全文（推出来的核心树） ──
  pushL1(p, l1, gran)

  // ── ② 抽线 + 炼卡 ──
  const s2 = step('extract')
  p('## L2 抽线 + 炼卡', '')
  p('> **线是从整体抽离的，不是按阅读顺序拼的。** 每条线先给一句「整条怎么走」，')
  p('> 再拿细部（段落标注 / 心理点 / 事件 / 逻辑链）去**校准方向**——校准点不拼线。')
  p('> 卡和线**同级**：**卡是一套套带时间戳的卡组**（同一东西在时间线各点的状态），由时间线串联，并与其他线产生联系。')
  p('')
  pushL2(p, l2, x.pipeline)
  if (s2.status !== '定' && !s2.lines?.length && !s2.cards?.length) {
    p(`> ${s2.why}。`)
    p('')
  } else {
    for (const l of s2.lines ?? []) {
      const isAxis = ['逻辑线', '时间线'].includes(l.name)
      p(`- **${l.name}**${isAxis ? '（横轴，不按波动线读）' : ''}：${l.abstraction?.whole
        ? `整体「${l.abstraction.whole}」`
        : l.status === '定' && l.features
          ? `整体图读出来：坡度 ${l.features.slope.toFixed(2)} · 净${l.features.drift > 0 ? '+' : ''}${l.features.drift} · ` +
            `峰 ${l.features.peaks.length} 谷 ${l.features.valleys.length}`
          : (l.why ?? '—')}`)
      if (!isAxis && l.abstraction?.turns?.length) {
        p(`  - 转向点：${l.abstraction.turns.map((t) => `段 ${t.para} ${t.dir > 0 ? '↑' : t.dir < 0 ? '↓' : '—'}${t.note ? `（${t.note}）` : ''}`).join('、')}`)
      }
      if (!isAxis && l.calibration?.measured) {
        const cb = l.calibration
        p(`  - 校准（细部点只校准方向，不拼线）：${cb.points} 个点里，合 ${cb.agree}、不合 ${cb.oppose}、读不出 ${cb.flat}` +
          `${cb.oppose ? `——**不合的在** ${cb.mismatches.map((m) => `段 ${m.para}（整体${m.want > 0 ? '↑' : '↓'}，标注${m.got > 0 ? '↑' : '↓'}）`).join('、')}` : ''}。`)
      }
      if (l.note) p(`  - ${l.note}`)
    }
    if (s2.notLines?.length) {
      p('')
      p('> **这些不是线**（作者 2026-12-01 点名，别塞进抽线里）：' + s2.notLines.join('；') + '。')
      p('')
    }
    if (s2.cards?.length) {
      p('| 卡组 | 类型 | 时间线（各时间点的状态） | 状态变化 |')
      p('|---|---|---|---|')
      for (const cd of s2.cards) {
        const line = cd.entries.map((e) => `段 ${e.para}${e.note ? `「${e.note}」` : ''}`).join(' → ')
        p(`| ${cd.id} ${cd.name} | ${cd.kind} | ${line} | ${cd.changes?.length ? `${cd.changes.length} 次` : '没变'} |`)
      }
      p('')
      p(`> 共 ${s2.cards.length} 个卡组：${Object.entries(s2.byKind ?? {}).map(([k, v]) => `${k} ${v} 组`).join('、')}。`)
      p('')
      for (const r of s2.readings ?? []) {
        const label = r.value?.kind && r.value?.name ? `${r.value.kind}卡「${r.value.name}」` : r.name
        p(`- **${label}**：${r.level} —— ${r.note}`)
      }
      p('')
    } else {
      p(`> 没有底账卡：${s2.why ?? '角色 / 背景 / 设定 / 事件 / 伏笔 / 关系 / 道具 / 意象 / 环境 都没标。'}`)
      p('>')
      p('> 标法：`cards: [{"kind":"角色","name":"她","at":"（第一次交代她的那句）",')
      p('> "fills":[{"at":"（后来补的那句）","note":"补了什么"}]}]`。卡与卡之间用 `links` 连边。')
      p('')
    }
  }

  const traceRows = x.cardTrace ?? []
  if (traceRows.length) {
    p('### 卡组延伸链（相邻状态有没有接上）')
    p('')
    p('> 依据：Cammarata《Neural Networks Are Already Clean》的「递归泛化」——概念沿邻近变体延伸。')
    p('> 卡组是一路在补的时间线；两次状态之间找不到共同要素、又不是节点处的有意转折，就是跳变。')
    p('')
    for (const tr of traceRows) {
      p('- **' + tr.name + '**：' + tr.level + '。' + tr.note)
    }
    p('')
  }

  // ── ③ 线关联 + 卡组网 ──
  const s3 = step('network')
  p('## L3 线关联 + 卡组网', '')
  if (s3.status !== '定') {
    p(`> ${s3.why}。`)
    p('')
  } else {
    for (const n of s3.notes ?? []) p(`- ${n}`)
    p('')
    const net = s3.cardNetwork
    if (net?.edges?.length) {
      p('| 从 | 到 | 类型 |')
      p('|---|---|---|')
      for (const e of net.edges) p(`| ${e.from} | ${e.to} | ${e.kind} |`)
      p('')
    }
    for (const r of s3.readings ?? []) p(`- **${r.name}**：${r.level} —— ${short(r.note)}`)
    if (s3.readings?.length) p('')
  }

  // ── ④ 线 × 卡（按位置）──
  const s4cross = step('cross')
  p('## L4 线 × 卡（按位置）', '')
  p('> 作者 2026-12-01：**按文章里的位置**看，哪条线从哪张卡上穿过——天气就是这么来的')
  p('> （时间线 × 环境卡）。这一步不拼线、不判卡，只报**在哪个位置上两者相交**。')
  p('')
  if (s4cross.status !== '定') {
    p(`> ${s4cross.why}。`)
    p('')
  } else {
    for (const n of s4cross.notes ?? []) p(`- ${n}`)
    p('')
    for (const r of s4cross.readings ?? []) {
      p(`- **${r.name}**：${r.level} —— ${short(r.note)}`)
    }
    if (s4cross.readings?.length) p('')
    if (s4cross.warnings?.length) {
      p('**预警（双边）—— 每一处后跟一份单边对照**')
      p('')
      for (const w of s4cross.warnings) {
        p(`- ${w.text}`)
        p(`  - 签名 \`${w.sig}\`（重跑后对一下这个签名还在不在）`)
        p('  - **单边对照（T1~T6，每次只动一边或各动一半，重跑后对照这个签名与相邻读数）**：')
        for (const t of w.trials ?? []) p(`    - ${t.trial}：${t.change} → ${t.expect}`)
        p('  - 规矩：**不要只改一边就算完**；每改一次都要重跑、对签名。预警还在→换另一种；消失了→再退半步看会不会冒出来。')
      }
      p('')
    }
  }

  // ── ⑤~⑧ 核验（0.5.15 只渲染核验；旧「找」路径停用） ──
  for (const layer of ['L5', 'L6', 'L7', 'L8']) pushCheckLayer(p, layer, verification)

  // ── ⑨ 手法 ──
  const s9 = step('devices')
  const psy = s9.psych
  const gated = s9.status !== '定'
  p('## L9 手法', '')
  if (gated) {
    p(`> ${s9.why}。`)
    p('> 下面这些是**原始读数**：节点没锚定，所以只报「写了什么」，不判「该不该有」。')
    p('')
  }
  p('### 手法一：心理五类（只出读数，不进分）', '')
  p('> 依据：`补充依据.txt` 4.1~4.4.3（作者 2026-12-01 写完）。五类是形态，不是高低。')
  p('> **描述 = 判法，只出读数**——分数归还没写的「详略」，这一节永远不进分。', '')
  if (!psy?.measured) {
    p(`> 这一版没判：${psy?.why ?? '没有心理标注'}。`)
    p('>')
    p('> 怎么标：`psych` 里每条给 `kind`（直接/间接/幻觉/错觉/侧写）和 `at`（引原文），' +
      '再按类补 `bg`/`res`/`ins`/`n`/`word`/`anchor`/`sub`/`enter`/`exit`/`fore`/`breach`/`back`。' +
      '完整格式用 `lt_schema` 看。')
    p('')
  } else {
    p('| 形态 | 处数 | 读到的档位 |')
    p('|---|---|---|')
    for (const kind of ['直接', '间接', '幻觉', '错觉', '侧写']) {
      const rs = psy.readings.filter((r) => r.kind === kind)
      if (!rs.length) {
        p(`| ${KIND_TITLE[kind]} | 0 | 这一篇没有这一类 |`)
        continue
      }
      const levels = {}
      for (const r of rs) levels[r.level] = (levels[r.level] ?? 0) + 1
      p(`| ${KIND_TITLE[kind]} | ${psy.counts[kind]} | ` +
        `${Object.entries(levels).map(([k, v]) => `${k}×${v}`).join('、')} |`)
    }
    p('')
    for (const kind of ['直接', '间接', '幻觉', '错觉', '侧写']) {
      const rs = psy.readings.filter((r) => r.kind === kind)
      if (!rs.length) continue
      p(`**${KIND_TITLE[kind]}**`)
      const seen = new Set()
      for (const r of rs.slice(0, 10)) {
        const key = `${r.id}|${r.level}`
        if (seen.has(key)) continue
        seen.add(key)
        const where = r.anchor?.para != null ? `段 ${r.anchor.para}` : '—'
        const coords = [r.anchor?.node, r.anchor?.group, r.anchor?.arc].filter(Boolean).join(' · ')
        p(`- ${where}${coords ? `（${coords}）` : ''} **${r.name}**：${r.level}` +
          `${r.note ? ` —— ${short(r.note)}` : ''}`)
      }
      p('')
    }
    if (psy.warnings.length) {
      p('> **要紧的几处**：')
      for (const w of psy.warnings.slice(0, 8)) p(`> - ${w}`)
      p('')
    }
    p('- 读不了的三条（工具不猜，交给你）：')
    for (const u of psy.unreadable) p(`  - **${u.name}**：${u.hint}`)
    p('')
  }

  p('### 手法二：节点三手段（内心活动 / 视角变化 / 细微波动）', '')
  p('> 作者 4.4.3：**同一个手段在两种关系下作用不同**——')
  p('> 同起同伏时它们是「转移注意力、防平滑」；此起彼伏时它们是「衔接与解释、收束同步」。')
  p('> 用了没有是读数，起没起到作用由你判。', '')
  if (gated) {
    p('> 节点没锚定，三手段这一节不判（等第 5 步给出节点）。')
    p('')
  } else if (!s9.devices?.length) {
    p('> 这一版没有可判的节点，三手段这一块空着。')
    p('')
  } else {
    p('| 节点 | 段 | 这一处的关系 | 写了 | 缺 | 该起的作用 |')
    p('|---|---|---|---|---|---|')
    for (const d of s9.devices) {
      const node = s9.nodes?.find((n) => `dev-${n.id}` === d.id)
      const wrote = Object.entries(d.value.has).filter(([, v]) => v).map(([k]) => DEVICE_LABELS[k])
      const miss = Object.entries(d.value.has).filter(([, v]) => !v).map(([k]) => DEVICE_LABELS[k])
      p(`| ${node?.kind ?? '节点'} | ${d.anchor?.para ?? '—'} | ${node?.relation?.relation ?? '未定'} | ` +
        `${wrote.join('、') || '一样都没写'} | ${miss.join('、') || '—'} | ` +
        `${d.expectations?.purpose ?? '—'} |`)
    }
    p('')
    for (const d of s9.devices) {
      if (!d.expectations) continue
      p(`- **段 ${d.anchor?.para}**：${d.note}`)
      p(`  - 内心活动该做的是：${d.expectations.inner}`)
      p(`  - 视角变化该做的是：${d.expectations.pov}`)
      p(`  - 细微波动该做的是：${d.expectations.micro}`)
    }
    p('')
    if (s9.deviceWarnings?.length) {
      for (const w of s9.deviceWarnings) p(`> ⚠️ ${w}`)
      p('')
    }
  }

  if (s9.narrative) {
    p('### 手法三：叙事（剧情线的显化）', '')
    p('> 作者 2026-12-08 写完 1.2 事件叙述。三段判法：**逻辑链完整度**（因/过程/果 + 缺失三态）、')
    p('> **跨层衔接**（单元接不接得进上一层）、**脱离核心**（游离肿块）。只出读数，不进分。', '')
    const rs = s9.narrative.readings ?? []
    if (!rs.length) {
      p('> 这一版没判：没有逻辑链（1.2 的三段判法都要先有链）。')
      p('')
    } else {
      const order = { '关键信息模糊': 0, '肿块': 1, '接不进上一层': 2, '有意留白（伏笔）': 3, '回收（不算缺失）': 4, '完整': 5 }
      for (const r of rs.slice().sort((a, b) => (order[a.level] ?? 9) - (order[b.level] ?? 9))) {
        p(`- ${r.anchor?.para != null ? `段 ${r.anchor.para} ` : ''}**${r.name}**：${r.level} —— ${r.note}`)
      }
      p('')
    }
    if (s9.narrative.notes?.length) {
      for (const n of s9.narrative.notes) p(`> ${n}`)
      p('')
    }
  }

  const desc = x.measured.find((m) => m.measures)
  if (desc) {
    const d = desc.measures
    p('### 描写判法（台阶 / 菜单）', '')
    p('> **台阶**有先后：走到第几级就是第几级。**菜单**是并列的：用了哪几个角度，没有高低。')
    p('> **这一节是读数，不是分数**——两套判法现在都还没进分，理由见下。', '')
    if (d.channels.length) {
      p('| 通道 | 判法 | 标了几处 | 读到什么 |')
      p('|---|---|---|---|')
      for (const c of d.channels) {
        const levels = c.levels ?? []
        const read = c.measure === '台阶'
          ? (c.top ? `最高第 ${c.top} 级${levels[c.top - 1] ? `（${levels[c.top - 1]}）` : ''}` : '没给级数')
          : c.measure === '菜单'
            ? (c.angles.length ? c.angles.join(' / ') : '没给角度')
            : (c.ways.length ? c.ways.join(' / ') : '没给做法')
        p(`| ${c.chan} | ${c.measure} | ${c.n} | ${read} |`)
      }
      p('')
    }
    p('- 加分侧这一篇仍按**落住率**算：判法**只报读数，不进分**。' +
      '作者的「描述」补充依据还没写完，这一级该怎么加权是他的判断——写出来之前，工具不替他定。')
    if (d.channels.some((c) => c.measure === '菜单')) {
      p('- 菜单类的角度没有「更好」可言——名次由你排，不由分数排。')
    }
    if (d.unmarked) {
      p(`- 还有 ${d.unmarked} 处承载物没标判法——没标的只算落住率，不进这张表。`)
    }
    p('- **怎么自己判**：台阶类看「这一处需不需要再往下一级」（剧情要展开就往下走，' +
      '不需要就停在这一级）；菜单类看「这几个角度够不够把这处描出来」，多了是堆砌。')
    p('')
  }

  // 碰撞表（跨维度，只报冲突）
  if (collisions.length) {
    p('### 碰撞表（跨维度 · 只报冲突）')
    p('')
    p('> 作者 2026-12-09：把不同维度的读数摆在一起碰。**只报方向相反的**——两个维度都说好，说明不了什么。')
    p('> 这一版只碰现有维度（线 × 节点 / 线 × 线 / 心理 × 氛围）；抒情与阅读体验写完后再加。')
    p('')
    p('| 段 | 冲突 | 一边 | 另一边 | 怎么读 |')
    p('|---|---|---|---|---|')
    for (const c of collisions) {
      p('| ' + c.paras[0] + ' | ' + c.kind + ' | ' + c.a.dim + '：' + c.a.desc + ' | ' + c.b.dim + '：' + c.b.desc + ' | ' + c.note + ' |')
    }
    p('')
  }

  if (s9.lyric) {
    p('### 手法四：抒情（只报事实，三档待阅读体验）')
    p('')
    p('> 作者 2026-12-09 写完 2.1：抒情是旁白，不属于任何线与卡，影响读者对抒情对象的认知与认同。')
    p('> 位置应落在：冲顶前 / 探底前 / 高潮后余韵 / 结束段。**好坏三档留给「阅读体验」判。**')
    p('')
    const ls = s9.lyric.readings ?? []
    if (!ls.length) {
      p('> 这一版没判：标注里没有 lyric 这一栏（不是没有抒情）。')
      p('')
    } else {
      for (const r of ls) {
        p(`- 段 ${r.para} **${r.name}**：${r.level} —— ${r.note}`)
      }
      p('')
    }
    if (s9.lyric.notes?.length) { for (const n of s9.lyric.notes) p(`> ${n}`); p('') }
  }

  // ── ⑩ 文字 ──
  const s10 = step('text')
  p('## L10 文字', '')
  p(`> ${s10.independent ?? ''}`)
  p('')
  const textGroups = [['para-', '段与段'], ['sent-', '句与句'], ['clause-', '句内结构'], ['more-', '其他更细']]
  for (const [prefix, title] of textGroups) {
    const rs = (s10.readings ?? []).filter((r) => String(r.id).startsWith(prefix))
    if (!rs.length) continue
    p(`**${title}**`)
    for (const r of rs) p(`- ${r.name}：${r.level} —— ${r.note}`)
    p('')
  }
  if (!(s10.readings ?? []).length) {
    p('> 这一层没有可报的读数。')
    p('')
  }

  const hitLines = collapseRepeats(x.hits)
  if (hitLines.length) {
    p('## 哪里会掉队', '')
    for (const h of hitLines.slice(0, 12)) {
      p(h.para != null ? `- 段 ${h.para}：${h.text}` : `- ${h.text}`)
    }
    if (hitLines.length > 12) p(`- …还有 ${hitLines.length - 12} 类`)
    p('')
  }

  const hintLines = collapseRepeats(x.hints)
  if (hintLines.length) {
    p('## 要改但没扣分的（给「改良意见」用）', '')
    p('> 这些不影响大方向判断，所以不扣分；但**写改良意见时要提**。', '')
    for (const h of hintLines.slice(0, 12)) {
      p(h.para != null ? `- 段 ${h.para}：${h.text}` : `- ${h.text}`)
    }
    p('', '---', '')
  }

  if (x.unmeasured.length) {
    p('## 未测项（不计分、不折算）', '')
    p('> 这些项这一版还没法测，所以分母变小了。**分数不能和别的文章横比。**', '')
    for (const u of x.unmeasured) {
      p(`- **${u.label}** — ${u.reason}`)
      const hint = itemJudge(u.key)
      if (hint) p(`  - **你自己判**：${hint}`)
    }
    p('', '---', '')
  }

  p('## 怎么跟他说', '')
  p('> **一段话，四块，按这个顺序。别把上面那些数字搬给他。**', '')
  p('**① 总分** —— 一行，不带颜文字', '')
  p('```')
  const ranked = [...x.measured]
    .map((m) => ({ ...m, lost: (m.full ?? 0) - (m.got ?? 0) }))
    .sort((a, b) => b.lost - a.lost)
  const worst = ranked[0]
  const weakest = worst && worst.lost > 0.5 ? worst.label : ''
  const byRate = [...x.measured]
    .filter((m) => (m.full ?? 0) > 0)
    .map((m) => ({ ...m, rate: m.got / m.full }))
    .sort((a, b) => a.rate - b.rate)
  const lowRate = byRate[0]
  const verdict = weakest && lowRate
    ? `丢分最多：${weakest}；得分率最低：${lowRate.label}（${Math.round(lowRate.rate * 100)}%）`
    : '没有明显短板'
  const fullText = Number.isInteger(x.measuredFull)
    ? String(x.measuredFull)
    : x.measuredFull.toFixed(2)
  const gap = Math.round((100 - x.measuredFull) * 100) / 100
  const umNames = x.unmeasured.map((u) => u.label)
  const umText = umNames.length > 2 ? `${umNames.length} 项未测` : `${umNames.join('、')}未测`
  const whyNotFull = umNames.length ? `（${umText}，分母少 ${gap}）` : ''
  p(`${x.total.toFixed(1)} / ${fullText}${whyNotFull}。${verdict}。`)
  p('```', '')
  p('**② 结论** —— 2~3 句，挑最要紧的一两处，说人话', '')
  p(
    '**③ 鞭策** —— 80~120 字。\n' +
      '- **用最软萌的语气说最嫌弃的话**，嫌弃要一针见血、指到段或句。\n' +
      '- **自称用「鱼鱼」，不用「我」。**\n' +
      '- **语气词只放整段话的最后**：分号前、逗号后、句子中间一个都不挂。\n' +
      '  反例：「鱼鱼早忘了它是谁塞的了喵；还有你这种写法……」——话没说完就挂了个喵。\n' +
      '- **末尾必须带一个颜文字。**\n' +
      '- 表扬用软萌 + 傲娇（嘴上不认，内容透露喜欢），末尾带一个颜文字。\n' +
      '- 说话方式见 `lib/voice.md` —— **那是规则，不是建议**。\n' +
      '- 说完最后一件事就停，不替用户收尾。',
    '',
  )
  p('**④ 改良意见** —— 1~3 条，每条一个段号 + 一个动作；语气词只放在最后一条的末尾', '')

  p('### 这八个数只是原料，话由你说', '')
  p('**工具模拟读者反应并解析，只报解析结果和依据；最终判定由你（DSH）判。**', '')
  p('> **师傅领进门，修行在个人。** 灵魂雷达给的是**依据、方向和上下限**，不是「具体多少」——')
  p('> 读多少、写多少、改多少，靠 DSH 自己多用多调；量只能在用里定，不能在文档里定。', '')
  p(
    '读者是虚构的。这些数是从标注推出来的，而标注是**你**读这篇时写的。' +
      '真正的读者在屏幕那头——他的年龄、口味、正在写什么、写给谁看，' +
      '这些插件不知道，**而你知道**（或者问得出来）。',
    '',
  )
  p('所以分工是这样：')
  p('')
  p('- 插件只回答一件事：**这一段读者会不会掉队**。出了这个范围，它的判断不作数。')
  p(
    '- 标注里写着「待核」「未测」「判不了」的地方，就是插件承认自己看不清的地方——' +
      '**那些地方必须你补**，别把「未测」当成「没问题」。',
  )
  p(
    '- 用户写的是日记、草稿、实验性的东西，标准要跟着调。这份读数按「给读者看的成稿」给的，' +
      '**不是按用户的实际目的给的**。',
  )
  p('')
  p(
    '**但是**：调的是**解读**，不是**读数**。分数就是分数，别因为它看着低就往上找补，' +
      '也别因为你觉得写得好就替它辩护。你要做的是——拿着这个数，结合你对他知道的一切，' +
      '说一句对他有用的话。',
    '',
  )

  p('### 全篇不许出现', '')
  p('- 分项表格、百分比、判据名')
  p('- 「根据雷达数据显示」「经过多维度分析」')
  p('')
  p('### 结尾怎么收', '')
  p('**不加客套。** 不许出现：`加油！` `期待你的下一篇` `相信你可以写得更好`。')
  p('说完改良意见就停。')

  p('', '---', '')
  p('## 结构化读数（JSON）', '')
  p('> 全量 JSON **不内联在正文**：`lt_score` 在返回值的 `json` 字段里给；')
  p('> demo 另存为 `lib/demo-report.json`。正文只留结论，证据/锚点/逐条读数都在 JSON。')
  p('')

  return normalizeLegacyAnchors(L.join('\n'), l1, l2)
}


export { STEPS, DEVICE_LABELS, KIND_TITLE }
