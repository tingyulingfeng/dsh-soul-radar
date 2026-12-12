/**
 * P5~P8：从「找」改「顺序交叉核验」。
 *
 * 作者 2026-12-12 第 4 步要求：
 *   · 矛盾只报不改：checks / failures[] 里写，绝不回写 L1 核心树 / L2 节点；
 *   · 上层不是「定」，下层直接 `未测` + `gate.blockedBy=上游 id` + failures 记一条；
 *   · 顺序固定 L8 → L7 → L6 → L5；链式阻断，不是只停一层。
 *
 * 这个模块只读 coreTree / l2。所有数组都复制后再排序，不 push 输入。
 *
 * 注意：L1 的状态/来源只在 readL1Rollup() 里**读取**一次，汇总进 checks.rollup；
 * 这里没有任何 `coreTree.xxx = ...` 赋值。grep `coreTree\.[A-Za-z]+\s*=` 会把
 * `===` 的第一个 `=` 也匹配进来，看起来像赋值——实际全是比较。
 */

const ORDER = ['L8', 'L7', 'L6', 'L5']

const LAYER_TITLE = {
  L5: '节点核验',
  L6: '段落群核验',
  L7: '单元剧情核验',
  L8: '单元故事核验（含全文闭合）',
}

const anchorOf = (x) => {
  if (!x) return null
  return x.anchor ?? {
    para: x.para ?? null,
    group: x.groupId ?? x.id ?? null,
    unitPlot: x.unitPlotId ?? null,
    core: x.coreId ?? null,
  }
}

const claimOf = (core, fallback) => core?.process?.text || fallback || '（未记录变化过程）'

function check({
  id, layer, subject, upper, lower, diff = null, verdict, confidence,
}) {
  return {
    id,
    layer,
    title: LAYER_TITLE[layer],
    subject,
    upper,
    lower,
    diff,
    verdict,
    confidence,
    gate: { blockedBy: null },
  }
}

function confidenceOf(core, level = null) {
  const c = level ?? core?.confidence
  const l = c === '高' ? '高' : c === '低' ? '低' : '中'
  return { level: l, why: l === '高' ? '核心有事件卡/直接证据' : l === '低' ? '证据不足' : '核心是推定的，或只覆盖一部分' }
}

function failFromCheck(c) {
  return {
    id: `fail-${c.id}`,
    layer: c.layer,
    kind: c.verdict === '矛盾' ? 'contradiction' : 'unchecked',
    subject: c.subject.id,
    reason: c.diff?.why || (c.verdict === '矛盾' ? '上下层对不上' : '证据不足，未核'),
    blockedBy: null,
    anchor: c.subject.anchor,
    whatToFix: c.verdict === '矛盾' ? '看两边各是什么，由 DSH 判改哪边；工具不改前层' : '补证据后重核',
    whoJudges: 'DSH',
  }
}

/** L5：节点是否属于该单元剧情核心。 */
function layerL5({ coreTree, l2 }) {
  const cores = new Map((coreTree.unitPlotCores ?? []).map((c) => [c.id, c]))
  return [...(l2.nodes ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id))).map((node) => {
    const core = cores.get(node.coreId)
    const inCore = core && Array.isArray(core.groups) && core.groups.includes(node.groupId)
    let verdict = '一致'
    let diff = null
    let why = ''
    if (!core) { verdict = '未核'; why = '节点找不到所属核心' }
    else if (!inCore) {
      verdict = '矛盾'
      diff = {
        at: node.para,
        upper: `核心 ${core.id} 的范围是段落群 ${(core.groups ?? []).join('、') || '—'}`,
        lower: `节点 ${node.id} 在段落群 ${node.groupId ?? '—'}（段 ${node.para}）`,
        why: '节点不属于该核心的段落群',
      }
    } else if (core.process?.direction == null && core.process?.amplitude == null) {
      verdict = '未核'
      why = '核心只有状态文字，没有方向/幅度，节点无从对齐'
    }
    return check({
      id: `chk-L5-${node.id}`,
      layer: 'L5',
      subject: { kind: 'node', id: node.id, anchor: anchorOf(node) },
      upper: { claim: claimOf(core), source: `L1 ${core?.id ?? '—'}.process`, anchor: core ? { paras: [core.from, core.to], core: core.id } : null, evidence: core?.process?.evidence ?? [] },
      lower: { claim: `${node.kind}：段 ${node.para}，群 ${node.groupId}，v=${node.v}`, source: `L2 ${node.id}`, anchor: anchorOf(node), evidence: [] },
      diff,
      verdict,
      confidence: verdict === '未核'
        ? { level: '低', why }
        : confidenceOf(core),
    })
  })
}

/** L6：段落群是否围绕所属单元剧情的核心。 */
function layerL6({ coreTree, l1Rollup }) {
  const cores = new Map((coreTree.unitPlotCores ?? []).map((c) => [c.id, c]))
  const units = coreTree.unitPlots ?? []
  return [...(coreTree.groups ?? [])].sort((a, b) => a.id.localeCompare(b.id)).map((group) => {
    const unit = units.find((u) => (u.groups ?? []).includes(group.id))
    const core = unit ? cores.get(unit.coreId) : null
    let verdict = '一致'
    let diff = null
    let why = ''
    if (!unit || !core) { verdict = '未核'; why = '段落群找不到所属单元剧情/核心' }
    else if (!Array.isArray(group.imageIds) || !group.imageIds.length) {
      verdict = '未核'
      why = l1Rollup.groupSource === '意象卡' ? '群没有意象 id' : '群是标注/默认兜底，不是意象切出来的'
    }
    return check({
      id: `chk-L6-${group.id}`,
      layer: 'L6',
      subject: { kind: 'group', id: group.id, anchor: { paras: [group.from, group.to], group: group.id, unitPlot: unit?.id ?? null, core: core?.id ?? null } },
      upper: { claim: claimOf(core), source: `L1 ${core?.id ?? '—'}.process`, anchor: core ? { paras: [core.from, core.to], core: core.id } : null, evidence: core?.process?.evidence ?? [] },
      lower: { claim: `段落群 ${group.id}：段 ${group.from}–${group.to}，意象 ${group.imageNames?.join('、') || '—'}，功能 ${group.fn || '—'}`, source: `L1 group ${group.id}`, anchor: { paras: [group.from, group.to], group: group.id }, evidence: [] },
      diff,
      verdict,
      confidence: verdict === '未核' ? { level: '低', why } : confidenceOf(core),
    })
  })
}

/** L7：单元剧情是否围绕所属单元故事的核心。 */
function layerL7({ coreTree }) {
  const story = (coreTree.unitStoryCores ?? [])[0] ?? null
  return [...(coreTree.unitPlots ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id))).map((unit) => {
    let verdict = '一致'
    let diff = null
    let why = ''
    if (!story) { verdict = '未核'; why = '没有单元故事核心' }
    else if (!(story.unitPlots ?? []).includes(unit.id)) {
      verdict = '矛盾'
      diff = {
        at: unit.from,
        upper: `单元故事 ${story.id} 覆盖单元剧情 ${(story.unitPlots ?? []).join('、')}`,
        lower: `单元剧情 ${unit.id}（段 ${unit.from}–${unit.to}）不在这个单元故事里`,
        why: '单元剧情不在单元故事的辐射/范围里',
      }
    } else if (unit.from < story.from || unit.to > story.to) {
      verdict = '矛盾'
      diff = {
        at: unit.from,
        upper: `单元故事范围 ${story.from}–${story.to}`,
        lower: `单元剧情范围 ${unit.from}–${unit.to}`,
        why: '单元剧情越出单元故事范围',
      }
    }
    return check({
      id: `chk-L7-${unit.id}`,
      layer: 'L7',
      subject: { kind: 'unitPlot', id: unit.id, anchor: { paras: [unit.from, unit.to], unitPlot: unit.id, core: unit.coreId } },
      upper: { claim: claimOf(story), source: `L1 ${story?.id ?? '—'}.process`, anchor: story ? { paras: [story.from, story.to], core: story.id } : null, evidence: story?.process?.evidence ?? [] },
      lower: { claim: unit.processText || `单元剧情 ${unit.id}`, source: `L1 unitPlot ${unit.id}`, anchor: { paras: [unit.from, unit.to], unitPlot: unit.id }, evidence: [] },
      diff,
      verdict,
      confidence: verdict === '未核' ? { level: '低', why } : confidenceOf(story, '中'),
    })
  })
}

/** L8：单元故事是否围绕全文核心、全文是否闭合。 */
function layerL8({ coreTree }) {
  const whole = coreTree.wholeCore ?? null
  return [...(coreTree.unitStories ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id))).map((story) => {
    let verdict = '一致'
    let diff = null
    let why = ''
    const stray = coreTree.strayParas ?? []
    if (!whole) { verdict = '未核'; why = '没有全文核心' }
    else if (story.from < whole.from || story.to > whole.to) {
      verdict = '矛盾'
      diff = {
        at: story.from,
        upper: `全文范围 ${whole.from}–${whole.to}`,
        lower: `单元故事范围 ${story.from}–${story.to}`,
        why: '单元故事越出全文范围',
      }
    } else if (stray.length) {
      verdict = '矛盾'
      diff = {
        at: stray[0],
        upper: `全文核心 ${whole.id} 包住全部单元故事`,
        lower: `还有 ${stray.length} 段没归属（段 ${stray.slice(0, 6).join('、')}）`,
        why: '有段落没被单元故事/单元剧情覆盖',
      }
    }
    return check({
      id: `chk-L8-${story.id}`,
      layer: 'L8',
      subject: { kind: 'unitStory', id: story.id, anchor: { paras: [story.from, story.to], unitStory: story.id, core: whole?.id ?? null } },
      upper: { claim: claimOf(whole), source: `L1 ${whole?.id ?? '—'}.process`, anchor: whole ? { paras: [whole.from, whole.to], core: whole.id } : null, evidence: whole?.process?.evidence ?? [] },
      lower: { claim: story.processText || `单元故事 ${story.id}`, source: `L1 unitStory ${story.id}`, anchor: { paras: [story.from, story.to], unitStory: story.id }, evidence: [] },
      diff,
      verdict,
      confidence: verdict === '未核' ? { level: '低', why } : confidenceOf(whole, '中'),
    })
  })
}

const LAYER_FN = { L8: layerL8, L7: layerL7, L6: layerL6, L5: layerL5 }

function readL1Rollup(coreTree) {
  return {
    coreStatus: coreTree.coreStatus ?? null,
    unitPlotStatus: coreTree.unitPlotStatus ?? null,
    unitStoryStatus: coreTree.unitStoryStatus ?? null,
    wholeStatus: coreTree.wholeStatus ?? null,
    groupSource: coreTree.groupSource ?? null,
    hasWholeCore: Boolean(coreTree.wholeCore),
    unitStoryCores: (coreTree.unitStoryCores ?? []).length,
    unitPlots: (coreTree.unitPlots ?? []).length,
    unitStories: (coreTree.unitStories ?? []).length,
  }
}

function structuralGate(layer, l1Rollup, l2) {
  if (layer === 'L8') {
    return l1Rollup.wholeStatus === '定' && l1Rollup.hasWholeCore && l1Rollup.unitStories
      ? { ok: true, blockedBy: null, why: null }
      : { ok: false, blockedBy: 'L1', why: 'L1 全文核心/单元故事未定' }
  }
  if (layer === 'L7') {
    return l1Rollup.unitStoryStatus === '定' && l1Rollup.unitStoryCores
      ? { ok: true, blockedBy: null, why: null }
      : { ok: false, blockedBy: 'L1', why: 'L1 单元故事核心未定' }
  }
  if (layer === 'L6') {
    return l1Rollup.unitPlotStatus === '定' && l1Rollup.unitPlots
      ? { ok: true, blockedBy: null, why: null }
      : { ok: false, blockedBy: 'L1', why: 'L1 单元剧情未定' }
  }
  return l1Rollup.coreStatus === '定' && l2.statuses?.nodesStatus === '定' && (l2.nodes ?? []).length
    ? { ok: true, blockedBy: null, why: null }
    : { ok: false, blockedBy: 'L2', why: 'L1 核心或 L2 节点未定' }
}

/**
 * @param {{coreTree:object,l2:object,overrides?:Record<string,'未测'|'定'>}} input
 *   overrides 是测试钩子：只影响本层状态，用来验证链式阻断；不改任何输入对象。
 */
export function runChecks({ coreTree = null, l2 = null, overrides = {} } = {}) {
  const checks = []
  const failures = []
  const statuses = {}
  const gates = {}
  const executed = []
  if (!coreTree || !l2) {
    return {
      order: ORDER, executed, statuses: Object.fromEntries(ORDER.map((l) => [l, '未测'])),
      gates: Object.fromEntries(ORDER.map((l) => [l, { blockedBy: 'L1/L2' }])),
      rollup: null,
      checks: [], failures: [{ layer: 'P5~P8', kind: 'gate', subject: '核验', reason: '没有 L1/L2', blockedBy: 'L1/L2', anchor: null, whatToFix: '先跑 L1/L2', whoJudges: 'DSH' }],
    }
  }
  // 只读汇总：L1 的原状态在这里读一次，后面全部用 l1Rollup，不回写 coreTree。
  const l1Rollup = readL1Rollup(coreTree)

  for (const layer of ORDER) {
    const prev = ORDER[ORDER.indexOf(layer) - 1] ?? null
    gates[layer] = { blockedBy: null }

    if (overrides[layer] && overrides[layer] !== '定') {
      statuses[layer] = overrides[layer]
      gates[layer] = { blockedBy: 'override', why: `测试钩子：强制 ${layer}=${overrides[layer]}` }
      failures.push({
        layer, kind: 'gate', subject: LAYER_TITLE[layer], reason: `测试钩子强制 ${layer} 未测`, blockedBy: 'override', anchor: null, whatToFix: '按真实上游补证据', whoJudges: 'DSH',
      })
      continue
    }

    const sg = structuralGate(layer, l1Rollup, l2)
    // 顺序优先：上一层不是定，先按链式阻断报上一层；链比本层结构缺失更早发生。
    if (prev && statuses[prev] !== '定') {
      statuses[layer] = '未测'
      gates[layer] = { blockedBy: prev, why: `上层 ${prev} 不是定：${statuses[prev]}` }
      failures.push({ layer, kind: 'gate', subject: LAYER_TITLE[layer], reason: `上层 ${prev} 不是定：${statuses[prev]}`, blockedBy: prev, anchor: null, whatToFix: `先把 ${prev} 核完`, whoJudges: 'DSH' })
      continue
    }
    if (!sg.ok) {
      statuses[layer] = '未测'
      gates[layer] = { blockedBy: sg.blockedBy, why: sg.why }
      failures.push({ layer, kind: 'gate', subject: LAYER_TITLE[layer], reason: sg.why, blockedBy: sg.blockedBy, anchor: null, whatToFix: `先补 ${sg.blockedBy}`, whoJudges: 'DSH' })
      continue
    }

    executed.push(layer)
    const rows = LAYER_FN[layer]({ coreTree, l2, l1Rollup })
    checks.push(...rows)
    const hasConclusion = rows.some((r) => r.verdict === '一致' || r.verdict === '矛盾')
    statuses[layer] = rows.length && hasConclusion ? '定' : '未测'
    if (!rows.length) {
      failures.push({ layer, kind: 'unmeasured', subject: LAYER_TITLE[layer], reason: '没有可核对象', blockedBy: null, anchor: null, whatToFix: '补 L1/L2 对象', whoJudges: 'DSH' })
    } else if (!hasConclusion) {
      failures.push({ layer, kind: 'unmeasured', subject: LAYER_TITLE[layer], reason: '全部未核，没有一致/矛盾结论', blockedBy: null, anchor: null, whatToFix: '补证据后重核', whoJudges: 'DSH' })
    }
    for (const r of rows) if (r.verdict !== '一致') failures.push(failFromCheck(r))
  }

  return {
    order: ORDER,
    executed,
    statuses,
    gates,
    // 汇总状态放 checks 自己身上；这是 L1 原状态的**副本**，不是回写。
    rollup: {
      coreStatus: l1Rollup.coreStatus,
      unitPlotStatus: l1Rollup.unitPlotStatus,
      unitStoryStatus: l1Rollup.unitStoryStatus,
      wholeStatus: l1Rollup.wholeStatus,
      groupSource: l1Rollup.groupSource,
      l1: l1Rollup,
      layers: { ...statuses },
    },
    checks,
    failures,
  }
}
