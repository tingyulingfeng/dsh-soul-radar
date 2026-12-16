/**
 * 2.核心（阅读体验）的 DSH 数据层。
 *
 * 判据来自 `补充依据.txt` 2.1~2.3：
 *   2.1 偏离核心；2.2 太多核心（含伪双线/真双核）；2.3 核心错位
 *   （定位有误 / 同层级错位：提前泄露、逻辑轴、时间轴、指向矛盾 / 脱离上层核心）。
 *
 * 插件不替 DSH 下结论：DSH 读出 coreSignals，这里按判据整理成
 * 五行读数、缺项和行动方向；不改分、不进 lt_rules。
 */

import { classifyCore } from './core-depth.js'

const LEVELS = ['高', '中', '低']
const TYPE_LABEL = {
  preempt: '提前泄露',
  'logic-axis': '逻辑轴混乱',
  'time-axis': '时间轴混乱',
  'direction-conflict': '指向矛盾',
  'goal-conflict': '目标冲突',
  'mutual-sabotage': '互相拆台',
}

const text = (v) => (v == null ? '' : String(v).trim())
const asLevel = (v) => {
  const s = typeof v === 'string' ? v.trim() : text(v?.level ?? v?.risk ?? v?.status)
  return LEVELS.includes(s) ? s : null
}
const maxLevel = (levels) => levels.includes('高') ? '高' : levels.includes('中') ? '中' : levels.includes('低') ? '低' : null
const typeLabel = (type) => TYPE_LABEL[type] ?? text(type)

function normalizeUnits(signals) {
  if (!signals) return []
  if (Array.isArray(signals)) return signals
  if (Array.isArray(signals.units)) return signals.units
  return [signals]
}

function unitName(unit, index) {
  return text(unit?.unit ?? unit?.name ?? unit?.label ?? unit?.id) || `单元${index + 1}`
}

function readDeviation(raw) {
  if (raw && typeof raw === 'object') return { level: asLevel(raw), why: text(raw.why ?? raw.note), evidence: raw.evidence }
  return { level: asLevel(raw), why: '', evidence: null }
}

function readOverload(unit) {
  if (Array.isArray(unit.lines) && unit.lines.length) {
    const c = classifyCore(unit.lines)
    const level = c.status === '定' ? '低' : c.status === '问题' ? '高' : null
    return {
      level,
      why: c.why,
      evidence: c,
      kind: c.kind,
      pseudoDual: c.pseudoDual,
      unified: c.unified,
      derivable: c.derivable,
      clueGaps: c.clueGaps,
    }
  }
  const o = unit.overload ?? unit.coreOverload ?? null
  if (o && typeof o === 'object') {
    return {
      level: asLevel(o),
      why: text(o.why ?? o.note),
      evidence: o.evidence,
      kind: text(o.kind) || null,
    }
  }
  return { level: asLevel(o), why: '', evidence: null, kind: null }
}

function readPositioning(core) {
  if (!core || typeof core !== 'object') return { level: null, why: '', evidence: null }
  const process = core.process && typeof core.process === 'object' ? core.process : null
  const how = text(core.how ?? (typeof core.process === 'string' ? core.process : null) ?? process?.how ?? process?.text ?? core.change)
  const anchor = core.anchor === true ? '锚定物' : text(core.anchor)
  const from = text(core.from)
  const to = text(core.to)
  if (how) {
    return { level: '低', why: '核心有变化过程（how），不是静态锚定物', evidence: core }
  }
  if (anchor) {
    return { level: '高', why: `静态核心：中心锚定物（${anchor}），不是变化过程`, evidence: core }
  }
  if (from || to) {
    return { level: '高', why: '只写了 from→to 的结果，没有“怎么变”的过程（how）', evidence: core }
  }
  return { level: null, why: '', evidence: core }
}

function readSameLevel(raw) {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  const rows = []
  for (const item of list) {
    if (!item) continue
    if (typeof item === 'string') {
      rows.push({ level: asLevel(item), types: [], why: '' })
      continue
    }
    const level = asLevel(item)
    const type = text(item.type ?? item.kind ?? '')
    rows.push({
      level,
      types: type ? [type] : [],
      why: text(item.why ?? item.note),
      evidence: item.evidence,
    })
  }
  const levels = rows.map((r) => r.level).filter(Boolean)
  const types = [...new Set(rows.flatMap((r) => r.types))]
  const why = rows.map((r) => r.why).filter(Boolean).join('；')
  return {
    level: maxLevel(levels),
    types,
    typeLabels: types.map(typeLabel),
    why,
    evidence: rows.map((r) => r.evidence).filter(Boolean),
  }
}

function readUpper(raw) {
  if (raw && typeof raw === 'object') {
    return {
      level: asLevel(raw),
      contribution: text(raw.contribution ?? raw.mode ?? raw.how),
      why: text(raw.why ?? raw.note),
      evidence: raw.evidence,
    }
  }
  return { level: asLevel(raw), contribution: '', why: '', evidence: null }
}

const row = (id, label, level, why = '', extra = {}) => ({
  id, label, level: level ?? '未测', why, ...extra,
})

/**
 * @param {{coreSignals?: object|object[]}} input
 */
export function buildCoreExperience({ coreSignals = null } = {}) {
  const unitsIn = normalizeUnits(coreSignals)
  if (!unitsIn.length) return { units: [], missing: [], followUp: [], action: null }

  const units = []
  const allMissing = []
  const allFollowUp = []
  for (let i = 0; i < unitsIn.length; i += 1) {
    const unit = unitsIn[i] ?? {}
    const missing = []
    const followUp = []
    const rows = []

    const dev = readDeviation(unit.deviation)
    if (!dev.level) {
      missing.push('deviation')
      followUp.push({ id: 'core_deviation', reason: '缺少偏离核心读数' })
    }
    rows.push(row('deviation', '偏离核心', dev.level, dev.why, { evidence: dev.evidence }))

    const over = readOverload(unit)
    if (!over.level) {
      missing.push('overload')
      followUp.push({ id: 'core_unification', reason: '缺少核心收束读数（lines/overload）' })
    }
    rows.push(row('overload', '太多核心（收束）', over.level, over.why, {
      kind: over.kind ?? null,
      pseudoDual: over.pseudoDual ?? null,
      unified: over.unified ?? null,
      derivable: over.derivable ?? null,
      clueGaps: over.clueGaps ?? [],
      evidence: over.evidence,
    }))

    const pos = readPositioning(unit.core)
    if (!pos.level) {
      missing.push('positioning')
      followUp.push({ id: 'core_positioning', reason: '缺少核心定位（过程 how / 锚定物 anchor）' })
    }
    rows.push(row('positioning', '核心定位', pos.level, pos.why, { evidence: pos.evidence }))

    const same = readSameLevel(unit.sameLevel ?? unit.same_level)
    if (!same.level) {
      missing.push('sameLevel')
      followUp.push({ id: 'core_same_level', reason: '缺少同层级错位读数' })
    }
    rows.push(row('sameLevel', '同层级错位', same.level, same.why || (same.typeLabels.length ? `类型：${same.typeLabels.join('、')}` : ''), {
      types: same.types,
      typeLabels: same.typeLabels,
      evidence: same.evidence,
    }))

    const up = readUpper(unit.upper)
    if (!up.level) {
      missing.push('upper')
      followUp.push({ id: 'core_upper', reason: '缺少脱离上层核心读数' })
    }
    rows.push(row('upper', '脱离上层核心', up.level, up.why || (up.contribution ? `贡献方式：${up.contribution}` : ''), {
      contribution: up.contribution,
      evidence: up.evidence,
    }))

    units.push({
      id: text(unit.id),
      unit: unitName(unit, i),
      rows,
      missing,
      followUp,
    })
    allMissing.push(...missing)
    allFollowUp.push(...followUp)
  }

  return {
    units,
    missing: [...new Set(allMissing)],
    followUp: allFollowUp.filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i),
    action: {
      direction: '先看核心定位是否落在变化过程；再看偏离、太多核心（没拧成一股）、同层错位、脱离上层。真双核/多核心要继续推导到唯一核心。',
      boundary: [
        '只作数据，不改分、不动 R/C/factor',
        '伏笔是延迟贡献，不是例外',
        '未测不等于没问题',
        '不替 DSH 决定改哪里',
        '静态核心=中心锚定物，不把锚定物当过程',
      ],
    },
  }
}
