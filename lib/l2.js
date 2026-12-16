/**
 * L2：从 L1 核心树推节点 / 节点辐射 / 波动线。
 *
 * 作者 2026-12-12 第 3 步要求：
 *   · 曲线只能在 L2 出，而且必须是从「核心的变化过程」推出来的，不是从原文段落重新扫一遍；
 *   · 节点必须归属到具体核心（哪个单元剧情的哪个节点），不能只报段号。
 *
 * 所以这个模块**只接收 L1 核心树**，不接收 bodyRows / p1Rows：
 *   L1 已经把群级 token 算成 groupValues；L2 只在核心自己的群范围里采样，
 *   用 core.process（before/after/direction/amplitude）做锚，不重新扫全文段落。
 * 如果 L1 没有核心/没有群值，L2 就报未测，不拿原文硬凑。
 */

import { BIG_DROP, NODE_MIN } from './pipeline.js'

const finite = (x) => Number.isFinite(Number(x))
const num = (x) => Number(x)
const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0)
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const round = (x) => Math.round(x)
const fmt = (x, d = 1) => (finite(x) ? num(x).toFixed(d) : '—')

function paraOf(group) {
  if (!group) return null
  return Math.round((Number(group.from) + Number(group.to)) / 2)
}

function weightOf(v, delta, kind) {
  return 1
    + Math.min(3, Math.abs(num(v ?? 0)) / 2)
    + Math.min(2, Math.abs(num(delta ?? 0)) / 3)
    + (kind === '转向' ? 1 : 0)
}

/** 群采样点 → 段级点（只在核心自己的群点之间线性插值，不扫原文）。 */
function densify(points) {
  const pts = [...points].sort((a, b) => a.para - b.para)
  const out = []
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]
    out.push({ ...a, interpolated: false })
    const b = pts[i + 1]
    if (!b) continue
    const span = b.para - a.para
    if (span <= 1) continue
    for (let p = a.para + 1; p < b.para; p += 1) {
      out.push({
        groupId: null,
        para: p,
        v: a.v + (b.v - a.v) * ((p - a.para) / span),
        interpolated: true,
        fromGroup: a.groupId,
        toGroup: b.groupId,
      })
    }
  }
  return out
}

function nodesForLine(line, core, unitPlotId) {
  const pts = [...line.points].sort((a, b) => a.para - b.para)
  if (pts.length < 2) return []
  const picked = []
  const add = (i, kind, delta) => {
    if (i < 0 || i >= pts.length) return
    if (picked.some((p) => p.i === i && p.kind === kind)) return
    picked.push({ i, kind, delta })
  }
  add(0, '起点', null)
  for (let i = 1; i < pts.length; i += 1) {
    const d = num(pts[i].v) - num(pts[i - 1].v)
    if (Math.abs(d) >= BIG_DROP) add(i, '断点', d)
  }
  for (let i = 1; i + 1 < pts.length; i += 1) {
    const prev = num(pts[i].v) - num(pts[i - 1].v)
    const next = num(pts[i + 1].v) - num(pts[i].v)
    if (prev > 0 && next < 0 && Math.abs(num(pts[i].v)) >= NODE_MIN) add(i, '峰', next)
    else if (prev < 0 && next > 0 && Math.abs(num(pts[i].v)) >= NODE_MIN) add(i, '谷', next)
    else if (prev !== 0 && next !== 0 && sign(prev) !== sign(next)) add(i, '转向', next)
  }
  add(pts.length - 1, '终点', null)
  return picked.map((p) => {
    const point = pts[p.i]
    const prev = p.i > 0 ? pts[p.i - 1].v : point.v
    const delta = p.delta ?? (num(point.v) - num(prev))
    return {
      groupId: point.groupId,
      para: point.para,
      kind: p.kind,
      v: point.v,
      delta,
      weight: weightOf(point.v, delta, p.kind),
      coreId: core.id,
      unitPlotId,
    }
  })
}

/**
 * @param {{coreTree: object}} input
 */
export function buildL2({ coreTree = null } = {}) {
  if (!coreTree || !Array.isArray(coreTree.unitPlotCores)) {
    return {
      coreProcesses: [],
      fluctuationLines: [],
      nodes: [],
      nodeRadiations: [],
      extract: { curve: { status: '未测', points: [], source: '没有 L1 核心树' } },
      statuses: { curveStatus: '未测', nodesStatus: '未测', radiationStatus: '未测' },
      status: '未测',
      failures: [{ layer: 'L2', kind: 'gate', subject: '核心树', reason: '没有 L1 核心树', whatToFix: '先跑 L1', whoJudges: 'DSH' }],
    }
  }
  const groupById = new Map((coreTree.groups ?? []).map((g) => [g.id, g]))
  const valueById = new Map((coreTree.groupValues ?? []).map((v) => [v.id, v]))
  const unitPlotByCore = new Map((coreTree.unitPlots ?? []).map((u) => [u.coreId, u.id]))
  const coreProcesses = []
  const fluctuationLines = []
  const failures = []
  let nodeNo = 0
  const nodes = []
  const nodeRadiations = []

  for (const core of coreTree.unitPlotCores) {
    const unitPlotId = unitPlotByCore.get(core.id) ?? null
    coreProcesses.push({
      coreId: core.id,
      unitPlotId,
      process: core.process,
      source: 'L1 核心树',
      derivedFrom: [`L1 ${core.id}.process`],
    })
    const groupIds = Array.isArray(core.groups) ? core.groups : []
    const points = groupIds.map((id) => {
      const g = groupById.get(id)
      const v = valueById.get(id)?.v
      if (!g || !finite(v)) return null
      return { groupId: id, para: paraOf(g), v: num(v) }
    }).filter(Boolean)
    if (points.length < 2) {
      failures.push({
        layer: 'L2',
        kind: 'unmeasured',
        subject: core.id,
        reason: `核心 ${core.id} 的群值不足 2 个，曲线推不出来`,
        blockedBy: null,
        anchor: { core: core.id, unitPlot: unitPlotId },
        whatToFix: '补群级 token，或给事件卡补方向/幅度',
        whoJudges: 'DSH',
      })
      continue
    }
    const line = {
      id: `fl-${core.id}`,
      coreId: core.id,
      unitPlotId,
      source: 'L1 核心过程 + L1 群级 token（不重扫段落）',
      derivedFrom: [`L1 ${core.id}.process`, 'L1 groupValues'],
      sampling: 'group（段落群均值）',
      points,
      pointsDense: densify(points),
      anchors: {
        before: core.process?.before ?? null,
        after: core.process?.after ?? null,
        direction: core.process?.direction ?? null,
        amplitude: core.process?.amplitude ?? null,
        text: core.process?.text ?? null,
      },
      processText: core.process?.text ?? null,
    }
    fluctuationLines.push(line)

    const local = nodesForLine(line, core, unitPlotId)
    for (const n of local) {
      nodeNo += 1
      const node = {
        id: `n${nodeNo}`,
        ...n,
        anchor: { para: n.para, group: n.groupId, unitPlot: unitPlotId, core: core.id },
        belongsTo: {
          level: 'unitPlotCore',
          coreId: core.id,
          unitPlotId,
          label: `单元剧情 ${unitPlotId ?? '—'} / 核心 ${core.id} 的${n.kind}`,
        },
      }
      nodes.push(node)
      const gi = groupIds.indexOf(n.groupId)
      const radius = clamp(round(node.weight), 1, 5)
      const lo = Math.max(0, gi - radius)
      const hi = Math.min(groupIds.length - 1, gi + radius)
      const gs = groupIds.slice(lo, hi + 1).map((id) => groupById.get(id)).filter(Boolean)
      nodeRadiations.push({
        nodeId: node.id,
        coreId: core.id,
        unitPlotId,
        fromGroup: gs[0]?.id ?? n.groupId,
        toGroup: gs[gs.length - 1]?.id ?? n.groupId,
        fromPara: gs[0]?.from ?? n.para,
        toPara: gs[gs.length - 1]?.to ?? n.para,
        groups: gs.map((g) => g.id),
        radiusGroups: radius,
      })
    }
  }

  const curve = fluctuationLines.length
    ? {
      status: '定',
      source: 'L2 局部线拼接（从 L1 核心过程 + 群值；不重扫段落）',
      derivedFrom: fluctuationLines.map((l) => l.id),
      points: fluctuationLines.flatMap((l) => l.points.map((p) => ({ ...p, coreId: l.coreId, unitPlotId: l.unitPlotId }))),
      seams: [],
    }
    : { status: '未测', points: [], source: '没有可推的核心局部线' }
  const statuses = {
    curveStatus: fluctuationLines.length ? '定' : '未测',
    nodesStatus: nodes.length ? '定' : '未测',
    radiationStatus: nodeRadiations.length ? '定' : '未测',
  }
  if (!fluctuationLines.length) {
    failures.push({ layer: 'L2', kind: 'unmeasured', subject: '曲线', reason: '没有核心局部线', whatToFix: '先补 L1 核心/群值', whoJudges: 'DSH' })
  }
  return {
    coreProcesses,
    fluctuationLines,
    nodes,
    nodeRadiations,
    extract: { curve },
    statuses,
    status: Object.values(statuses).every((s) => s === '定') ? '定' : '未测',
    failures,
  }
}
