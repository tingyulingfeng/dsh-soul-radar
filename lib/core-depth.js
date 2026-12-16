/**
 * 2.核心的插件侧判据（不改 `补充依据.txt` 原文；原文旧口径留作对照）。
 *
 * 作者 2026-12-15 补充：
 *   两条明线=主角/同桌的动作；
 *   两条暗线=主角/同桌的心理变化；
 *   更深层暗线=两人关系的进展 → 这才是核心。
 *   “更深”不是埋得更深，而是需要多一次推导。
 *
 * 因此本模块不靠“哪条线更重要”拍脑袋，而是看推导链：
 *   - `derivedFrom` 记录一条线从哪条线推出来；没父线的是明线（第 1 层）；
 *   - 每多推导一次，深度 +1；最深的一层才是核心候选；
 *   - 只有一个最深线 = 单核心；多个最深线且没有共同更上层 = 真双核；
 *   - 多条明线/暗线汇到同一条更深线 = 单核心的“伪双线”。
 */

export const CORE_DEPTH_CRITERIA = Object.freeze({
  core: '核心是更深层的暗线；更深＝需要多一次推导，不是埋得深。',
  pseudoDual: '两条以上明线/暗线汇到同一条更深暗线＝单核心（伪双线）。',
  trueDual: '多条线推到最深也没有共同的更上层＝没有拧成一股（真双核）；不是合法终态，要继续推导到唯一核心。',
  clues: '每一层推导都要给读者跟得上的线索；缺线索或埋太深，读者推不出唯一核心，也是问题。',
  unique: '同一单元最终必须只有一个核心；只要读者不能推导出唯一核心，就有问题。',
  unmeasured: '只有明线，或推导链不完整＝未测，不硬定核心。',
})

function unmeasured(why, issues = [], extra = {}) {
  return {
    status: '未测',
    kind: 'unmeasured',
    core: null,
    deepest: [],
    surfaceLines: [],
    darkLines: [],
    supportingLines: [],
    pseudoDual: false,
    unified: false,
    derivable: false,
    clueGaps: [],
    next: null,
    depth: 0,
    issues,
    why,
    criteria: CORE_DEPTH_CRITERIA,
    ...extra,
  }
}

function clueList(raw) {
  const value = raw?.clues ?? raw?.clue ?? raw?.evidence
  if (Array.isArray(value)) return value.filter((x) => x != null && String(x).trim() !== '').map(String)
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  return []
}

/**
 * 把一组线按 `derivedFrom` 的推导链分层，判断核心结构。
 *
 * 输入线的最小形状：{ id, name, derivedFrom?: string[] }
 * 返回的 `core`（单核心时）是推导最深的那条线；`depth` 是它的推导层数。
 */
export function classifyCore(lines) {
  if (!Array.isArray(lines) || lines.length === 0) {
    return unmeasured('没有线，核心未测')
  }

  const byId = new Map()
  const issues = []
  for (const raw of lines) {
    if (!raw || typeof raw !== 'object' || !raw.id) {
      issues.push('线缺 id，已跳过')
      continue
    }
    if (byId.has(raw.id)) {
      issues.push(`线的 id 重复：${raw.id}`)
      continue
    }
    byId.set(raw.id, {
      ...raw,
      derivedFrom: Array.isArray(raw.derivedFrom) ? raw.derivedFrom.map(String) : [],
      clues: clueList(raw),
    })
  }
  if (!byId.size) return unmeasured('没有可用的线，核心未测', issues)

  const depths = new Map()
  function depthOf(id, stack) {
    if (depths.has(id)) return depths.get(id)
    const row = byId.get(id)
    if (!row) return 1
    if (stack.has(id)) {
      issues.push(`derivedFrom 成环：${id}`)
      return 1
    }
    stack.add(id)
    let d = 1
    for (const parent of row.derivedFrom) {
      if (!byId.has(parent)) {
        issues.push(`${id}.derivedFrom 指向不存在的线：${parent}`)
        continue
      }
      d = Math.max(d, depthOf(parent, stack) + 1)
    }
    stack.delete(id)
    depths.set(id, d)
    return d
  }

  const rows = [...byId.values()].map((row) => ({ ...row, depth: depthOf(row.id, new Set()) }))
  const maxDepth = Math.max(...rows.map((r) => r.depth))
  const layerOf = (r) => (r.depth <= 1 ? '明线' : r.depth === maxDepth ? '更深暗线' : '暗线')
  const labeled = rows.map((r) => ({ ...r, layer: layerOf(r) }))

  if (maxDepth < 2) {
    return unmeasured('只有明线，还没有更深层的暗线；不能把动作当核心', issues, {
      surfaceLines: labeled,
      depth: maxDepth,
    })
  }

  const deepest = labeled.filter((r) => r.depth === maxDepth)
  const core = deepest.length === 1 ? deepest[0] : null
  const surfaceLines = labeled.filter((r) => r.depth === 1)
  const darkLines = labeled.filter((r) => r.depth > 1 && r.depth < maxDepth)
  const supportingLines = core ? labeled.filter((r) => r.id !== core.id) : labeled
  const kind = core ? 'single' : 'true-dual'
  const pseudoDual = Boolean(core) && surfaceLines.length >= 2 && darkLines.length >= 2
  const clueGaps = labeled
    .filter((r) => r.depth > 1 && r.derivedFrom.length > 0 && r.clues.length === 0)
    .map((r) => r.id)
  const unified = Boolean(core)
  const derivable = unified && clueGaps.length === 0
  const status = issues.length ? '未测' : !unified || !derivable ? '问题' : '定'

  let why
  if (status !== '定') {
    if (issues.length) why = `推导链有问题：${issues[0]}`
    else if (!unified) why = `最深一层有 ${deepest.length} 条线并列，没有共同的更上层——没有拧成一股（真双核），不是合法终态；继续推导到唯一核心`
    else why = `核心链有 ${clueGaps.length} 处缺线索（${clueGaps.join('、')}）：读者推不出唯一核心；埋太深或缺线索都算问题`
  } else if (pseudoDual) {
    why = `核心是第 ${maxDepth} 层暗线（多 ${maxDepth - 1} 次推导）——两条以上明线/暗线汇到同一条更深暗线，单核心的伪双线`
  } else {
    why = `核心是第 ${maxDepth} 层暗线（多 ${maxDepth - 1} 次推导），不是埋得深`
  }

  return {
    status,
    kind,
    core,
    deepest,
    surfaceLines,
    darkLines,
    supportingLines,
    pseudoDual,
    unified,
    derivable,
    clueGaps,
    next: !unified ? '继续推导，直到只剩一个核心' : clueGaps.length ? '补每层推导的线索，确保读者能跟到唯一核心' : null,
    depth: maxDepth,
    issues,
    why,
    criteria: CORE_DEPTH_CRITERIA,
  }
}
