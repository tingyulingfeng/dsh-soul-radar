/**
 * 0.5.15 分档器：先判 DSH 能不能一次吃下，再按减负增效的性价比选 light / standard / full。
 *
 * 作者 2026-12-12：
 *   一次吃不下 → 正应该用十步法（full）；
 *   一次能吃下 → 按性价比判断「用什么程度的十步法」。
 *
 * 这里不猜模型上限：capacity 由 DSH 传入；缺证据就报 capacity 未测，不硬说 true。
 * 所有系数都是**工具自定，可调**，不是作者判据。
 */

export const DEPTHS = ['light', 'standard', 'full']

/** 系数：工具自定，可调；改这里只影响分档，不影响判据/分数。 */
export const DEPTH_COEFFICIENTS = {
  safety: 0.8,
  charsPerToken: 1,
  // 读进来：每段标注（direction/strength/function）
  paraIn: 6,
  // 写出去：每段读数/报告行；和 paraIn 是两笔
  paraOut: 12,
  card: 40,
  line: 80,
  structGroup: 80,
  structUnitPlot: 160,
  structUnitStory: 240,
  structNode: 120,
  // 估算缺省值（没有标注统计时用）
  estimateGroupSize: 4,
  estimateUnitPlotsPerGroup: 4,
  estimateUnitStoriesPerUnitPlot: 2,
  estimateNodesPerPara: 10,
  // 性价比的定性门槛（工具自定）
  costHighParas: 300,
  costHighChars: 20000,
  costLowParas: 50,
  costLowChars: 3000,
  benefitHighCards: 6,
  benefitHighLines: 3,
}

const finite = (x) => Number.isFinite(Number(x))
const num = (x) => Number(x)
const ceil = (x) => Math.ceil(x)

/** 补齐结构对象数；缺的标 estimated。 */
export function estimateStats(stats = {}) {
  const paras = finite(stats.paras) ? Math.max(1, Math.floor(num(stats.paras))) : null
  const chars = finite(stats.chars) ? Math.max(0, Math.floor(num(stats.chars))) : null
  const cards = finite(stats.cards) ? Math.max(0, Math.floor(num(stats.cards))) : 0
  const lines = finite(stats.lines) ? Math.max(0, Math.floor(num(stats.lines))) : 0
  const estimated = []
  const pick = (key, fallback) => {
    if (finite(stats[key]) && num(stats[key]) >= 0) return Math.max(0, Math.floor(num(stats[key])))
    estimated.push(key)
    return fallback()
  }
  const groups = pick('groups', () => (paras ? ceil(paras / DEPTH_COEFFICIENTS.estimateGroupSize) : 0))
  const unitPlots = pick('unitPlots', () => (groups ? ceil(groups / DEPTH_COEFFICIENTS.estimateUnitPlotsPerGroup) : 0))
  const unitStories = pick('unitStories', () => (unitPlots ? ceil(unitPlots / DEPTH_COEFFICIENTS.estimateUnitStoriesPerUnitPlot) : 0))
  const nodes = pick('nodes', () => (paras ? ceil(paras / DEPTH_COEFFICIENTS.estimateNodesPerPara) : 0))
  return { chars, paras, cards, lines, groups, unitPlots, unitStories, nodes, estimated }
}

/** 结构对象的估算成本（按档位）。 */
export function structureTokens(depth, s, c = DEPTH_COEFFICIENTS) {
  if (depth === 'light') return 0
  const standard = s.groups * c.structGroup + s.unitPlots * c.structUnitPlot + s.unitStories * c.structUnitStory
  if (depth === 'standard') return standard
  return standard + (s.nodes + s.groups + s.unitPlots + s.unitStories) * c.structNode
}

/** 一档的总成本。 */
export function requiredTokens(depth, s, c = DEPTH_COEFFICIENTS) {
  const textTokens = finite(s.tokenEstimate) ? num(s.tokenEstimate) : ceil((s.chars ?? 0) / c.charsPerToken)
  return textTokens
    + (s.paras ?? 0) * c.paraIn
    + (s.cards ?? 0) * c.card
    + (s.lines ?? 0) * c.line
    + (s.paras ?? 0) * c.paraOut
    + structureTokens(depth, s, c)
}

const skippedFor = (depth) => depth === 'light'
  ? ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9']
  : depth === 'standard'
    ? ['L5', 'L6', 'L7', 'L8']
    : []

const failure = (kind, reason, whatToFix) => ({
  layer: 'depth',
  kind,
  subject: '本次分档',
  reason,
  blockedBy: null,
  anchor: null,
  whatToFix,
  whoJudges: 'DSH',
})

/**
 * @param {object} input
 * @param {'auto'|'light'|'standard'|'full'} [input.depth]
 * @param {{maxTokens?:number,maxParas?:number,tokenEstimate?:number,canReadInOnePass?:boolean}} [input.capacity]
 * @param {'quick'|'structure'|'full'} [input.goal]
 * @param {object} [input.stats] {chars,paras,cards,lines,groups,unitPlots,unitStories,nodes}
 * @param {object} [input.coefficients] override DEPTH_COEFFICIENTS (tests)
 */
export function estimateDepth({
  depth = 'auto',
  capacity = {},
  goal = 'structure',
  stats = {},
  coefficients = DEPTH_COEFFICIENTS,
} = {}) {
  const c = { ...DEPTH_COEFFICIENTS, ...(coefficients ?? {}) }
  const s = estimateStats(stats)
  s.tokenEstimate = finite(capacity.tokenEstimate) ? num(capacity.tokenEstimate) : undefined
  const failures = []
  const requested = DEPTHS.includes(depth) ? depth : 'auto'

  const hasBudget = finite(capacity.maxTokens) && num(capacity.maxTokens) > 0
  const hasText = finite(capacity.tokenEstimate) || (s.chars != null && s.chars >= 0)
  const hasParas = s.paras != null && s.paras > 0
  const capacityStatus = hasBudget && hasText && hasParas ? '定' : '未测'

  const maxTokens = hasBudget ? num(capacity.maxTokens) : null
  const maxParas = finite(capacity.maxParas) ? num(capacity.maxParas) : null
  const textTokens = finite(s.tokenEstimate) ? num(s.tokenEstimate) : ceil((s.chars ?? 0) / c.charsPerToken)
  const textPlusInput = textTokens + (s.paras ?? 0) * c.paraIn
  const textFits = maxTokens != null ? textPlusInput <= maxTokens * c.safety : false

  const required = Object.fromEntries(DEPTHS.map((d) => [d, requiredTokens(d, { ...s, tokenEstimate: s.tokenEstimate }, c)]))
  const fits = Object.fromEntries(DEPTHS.map((d) => [d, maxTokens != null
    ? required[d] <= maxTokens * c.safety && (maxParas == null || (s.paras ?? 0) <= maxParas)
    : false]))
  const fitDepths = DEPTHS.filter((d) => fits[d])

  const onePass = maxTokens != null ? textFits : null
  if (successBool(capacity.canReadInOnePass) && onePass === false) {
    failures.push(failure('capacity-mismatch', 'DSH 自报能一次吃下，但按公式核算放不下', '补 capacity/统计，或改跑 full（分块）'))
  } else if (successBool(capacity.canReadInOnePass) === false && onePass === true) {
    failures.push(failure('capacity-mismatch', 'DSH 自报不能一次吃下，但按公式核算是放得下', '核对 capacity/统计；以核算为准'))
  }

  if (capacityStatus === '未测') {
    failures.push(failure('capacity', '缺 maxTokens / tokenEstimate（或字数）/ paras，不能确认能不能一次吃下', '补 capacity 与段数；补不齐就按 standard 跑并标明'))
    const chosen = requested === 'auto' ? 'standard' : requested
    return result({
      depth: chosen,
      recommendation: 'standard',
      why: '容量未测：不能确认一次吃下；先按 standard，档位由 DSH 定',
      costBenefit: costBenefit(s, goal, c),
      capacity: { status: capacityStatus, maxTokens, maxParas, textTokens, paras: s.paras, required, fits, estimated: s.estimated },
      canReadInOnePass: null,
      skipped: skippedFor(chosen),
      failures,
    })
  }

  if (!textFits) {
    if (requested !== 'auto' && requested !== 'full') {
      failures.push(failure('capacity-override', `一次吃不下，显式档位 ${requested} 不够；已按 full（分块）跑`, '把档位改成 full，或缩小文本/预算'))
    }
    return result({
      depth: 'full',
      recommendation: 'full',
      why: '一次吃不下：正文+标注已超过预算的 80%，正应该用十步法（full）',
      costBenefit: costBenefit(s, goal, c),
      capacity: { status: capacityStatus, maxTokens, maxParas, textTokens, paras: s.paras, required, fits, estimated: s.estimated },
      canReadInOnePass: false,
      skipped: [],
      failures,
    })
  }

  if (!fitDepths.length) {
    failures.push(failure('capacity-overflow', '正文放得下，但加上结构/报告开销后没有一档放得下；按 full（分块）跑', '提高预算，或缩小标注/报告'))
    return result({
      depth: 'full',
      recommendation: 'full',
      why: '正文能读，但连同结构/报告开销没有任何一档放得下；按 full（分块）',
      costBenefit: costBenefit(s, goal, c),
      capacity: { status: capacityStatus, maxTokens, maxParas, textTokens, paras: s.paras, required, fits, estimated: s.estimated },
      canReadInOnePass: false,
      skipped: [],
      failures,
    })
  }

  const cb = costBenefit(s, goal, c)
  const autoPick = (() => {
    if (cb.benefit === '高' && fits.full) return 'full'
    if (cb.benefit === '低' && fits.light) return 'light'
    if (fits.standard) return 'standard'
    return fitDepths[fitDepths.length - 1]
  })()

  let chosen
  if (requested !== 'auto') {
    if (fits[requested]) chosen = requested
    else {
      chosen = fitDepths[fitDepths.length - 1]
      failures.push(failure('capacity-clamped', `显式档位 ${requested} 超出预算；已降到 ${chosen}`, `改跑 ${chosen}，或提高预算`))
    }
  } else {
    chosen = autoPick
  }

  return result({
    depth: chosen,
    recommendation: autoPick,
    why: whyText(chosen, autoPick, cb, s),
    costBenefit: cb,
    capacity: { status: capacityStatus, maxTokens, maxParas, textTokens, paras: s.paras, required, fits, estimated: s.estimated },
    canReadInOnePass: true,
    skipped: skippedFor(chosen),
    failures,
  })
}

function successBool(x) {
  if (x === true) return true
  if (x === false) return false
  return null
}

function result(x) {
  return {
    depth: x.depth,
    recommendation: x.recommendation,
    why: x.why,
    costBenefit: x.costBenefit,
    capacity: x.capacity,
    canReadInOnePass: x.canReadInOnePass,
    skipped: x.skipped,
    failures: x.failures,
  }
}

function costBenefit(s, goal, c) {
  let benefit
  if (goal === 'full') benefit = '高'
  else if (goal === 'quick') benefit = '低'
  else if (s.unitStories > 1 || s.lines >= c.benefitHighLines || s.cards >= c.benefitHighCards) benefit = '高'
  else if (s.unitStories <= 1 && s.lines <= 1 && s.cards <= 1) benefit = '低'
  else benefit = '中'

  let cost
  if ((s.paras ?? 0) >= c.costHighParas || (s.chars ?? 0) >= c.costHighChars) cost = '高'
  else if ((s.paras ?? 0) <= c.costLowParas && (s.chars ?? 0) <= c.costLowChars) cost = '低'
  else cost = '中'

  return {
    benefit,
    cost,
    why: `结构收益 ${benefit}（单元故事 ${s.unitStories}、线 ${s.lines}、卡 ${s.cards}）；建造成本 ${cost}（${s.paras ?? '—'} 段 / ${s.chars ?? '—'} 字）`,
  }
}

function whyText(chosen, autoPick, cb, s) {
  const parts = [
    `按容量与性价比选 ${chosen}（建议 ${autoPick}）`,
    cb.why,
  ]
  if (chosen === 'light') parts.push('轻量：不建核心树/线卡结构，只保留段落标注与八项判据/文字')
  if (chosen === 'standard') parts.push('标准：建核心树/节点/曲线/线卡，不做 L5~L8 核验')
  if (chosen === 'full') parts.push('全量：L1~L10 + L5~L8 核验')
  return parts.join('；')
}
