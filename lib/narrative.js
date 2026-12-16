/**
 * 叙事（剧情线的显化）——作者 2026-12-08 写完 1.2「事件叙述」后落地的三段判法。
 *
 * 作者的原话要点：
 *   · 事件分核心/非核心；只查核心事件。**核心事件的完整变化过程就是逻辑链**（因 → 过程 → 果）。
 *   · 缺哪一环 = 关键信息模糊。但缺失有三态：**埋（新欠的）/ 收（来还的）/ 漏（没交代）**。
 *     只有「漏」才是模糊；「收」不能判成缺失。
 *   · 二是：单元接不进上一层的时间轴与逻辑链（跨层）。
 *   · 三是：脱离核心——一切都要围绕本层核心，并向上层核心收束；脱离的部分是「肿块」。
 *
 * 这三样都只出读数、不进分（叙述的分数还没定），与心理五类同层。
 */

const paraOf = (x) => (Number.isFinite(Number(x?.para)) ? Number(x.para) : null)
const firstPara = (slot) => (slot?.paras?.length ? Number(slot.paras[0]) : null)

/** node.core 里存的是「角色卡「她」」这种带标签的字符串，取回名字。 */
function coreNames(node) {
  const out = new Set()
  const push = (s) => {
    if (!s) return
    const m = String(s).match(/「([^」]+)」/)
    out.add(m ? m[1] : String(s))
  }
  push(node?.core?.role)
  for (const e of node?.core?.events ?? []) push(e)
  for (const s of node?.core?.scenes ?? []) push(s)
  return out
}

/**
 * @param {object} ctx
 * @param {object[]} ctx.chains   逻辑链（readChains 的产物）
 * @param {object[]} ctx.hooks    伏笔（{plant, resolve} 段号）
 * @param {object[]} ctx.arcs     剧情段 [{id, from, to}]
 * @param {object[]} ctx.cards    卡组（含 entries/links/breaks）
 * @param {object[]} ctx.nodes    节点（含 core/para）
 * @returns {{readings:object[], notes:string[]}}
 */
export function judgeNarrative({ chains = [], hooks = [], arcs = [], cards = [], nodes = [] }) {
  const readings = []
  const notes = []
  const chainsList = Array.isArray(chains) ? chains : []

  // ── 一、逻辑链完整度 + 缺失三态 ──
  for (const [i, ch] of chainsList.entries()) {
    const slots = [
      { key: '因', label: '为什么发生', paras: ch.cause?.paras ?? [] },
      { key: '过程', label: '怎么一步步变成那样', paras: [...(ch.process?.setup ?? []), ...(ch.process?.middle ?? [])] },
      { key: '果', label: '最后落到什么状态', paras: ch.effect?.paras ?? [] },
    ]
    const present = slots.filter((s) => s.paras.length)
    const missing = slots.filter((s) => !s.paras.length)
    if (!missing.length) {
      readings.push({
        id: `narr_chain_${i + 1}`,
        name: `叙事·逻辑链 ${i + 1}`,
        level: '完整',
        anchor: { paras: present.flatMap((s) => s.paras), para: firstPara(present[0]) },
        value: { slots: slots.map((s) => ({ key: s.key, n: s.paras.length })) },
        note: `因 / 过程 / 果三格都在（${slots.map((s) => `${s.key} ${s.paras.length} 处`).join('、')}）——核心事件的变化过程是完整的。`,
        basis: '作者 2026-12-08：核心事件 = 一条完整的逻辑链（因 → 过程 → 果）',
      })
      continue
    }
    // 缺失处的段号：用链上已有部分的最近位置推（因缺→最前；果缺→最后；过程缺→中间）
    const anchorPara = firstPara(present[0]) ?? firstPara(present[present.length - 1])
    const at = anchorPara ?? null
    for (const s of missing) {
      const planted = hooks.some((h) => Number(h.plant) === at || (at != null && Math.abs(Number(h.plant) - at) <= 1))
      const resolved = hooks.some((h) => Number(h.resolve) === at || (at != null && Math.abs(Number(h.resolve) - at) <= 1))
      const state = planted ? '埋' : resolved ? '收' : '漏'
      readings.push({
        id: `narr_chain_${i + 1}_${s.key}`,
        name: `叙事·逻辑链 ${i + 1}·缺${s.key}`,
        level: state === '漏' ? '关键信息模糊' : state === '埋' ? '有意留白（伏笔）' : '回收（不算缺失）',
        anchor: { paras: at != null ? [at, at] : [], para: at },
        value: { missing: s.key, state, at },
        note: state === '漏'
          ? `这条链缺「${s.key}」（${s.label}），而附近没有伏笔登记——这就是作者说的**关键信息模糊**：读者不知道这一环，事件边界就定不住。`
          : state === '埋'
            ? `缺「${s.key}」，但附近登记了伏笔（埋）——有意留白，不判模糊。`
            : `缺「${s.key}」，但这里是前文伏笔的**回收**——还债的缺失不算模糊。`,
        basis: '作者 2026-12-08：缺失三态（埋 / 收 / 漏），只有「漏」才是关键信息模糊',
      })
    }
  }
  if (!chainsList.length) {
    notes.push('没有逻辑链：1.2 的三段判法（完整度 / 跨层 / 收束）都要先有链，这一步报未测。')
  }

  // ── 二、跨层衔接：每个单元有没有链覆盖 ──
  for (const arc of arcs) {
    const covered = chainsList.find((c) => {
      const ps = [...(c.cause?.paras ?? []), ...(c.effect?.paras ?? []), ...(c.process?.setup ?? []), ...(c.process?.middle ?? [])]
      return ps.some((p) => Number(p) >= arc.from && Number(p) <= arc.to)
    })
    if (!covered) {
      readings.push({
        id: `narr_link_${arc.id}`,
        name: `叙事·跨层衔接（${arc.id}）`,
        level: '接不进上一层',
        anchor: { paras: [arc.from, arc.to], para: arc.from },
        value: { arc: arc.id, from: arc.from, to: arc.to },
        note: `这个单元剧情（段 ${arc.from}–${arc.to}）没有被任何逻辑链覆盖——读者到这里会觉得「这段接不上前面」；` +
          '按作者 1.2 二是，这就是逻辑与时间轴脱轨。',
        basis: '作者 2026-12-08：单元要能衔接进上一层的逻辑与时间轴（入口/出口状态都要对齐）',
      })
    }
  }

  // ── 三、脱离核心：单元里有没有「肿块」 ──
  for (const arc of arcs) {
    const center = nodes
      .filter((n) => n.para >= arc.from && n.para <= arc.to)
      .sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))[0]
    const core = coreNames(center)
    if (!core.size) continue
    const inside = cards.filter((c) => c.entries.some((e) => e.para >= arc.from && e.para <= arc.to))
    const linkedToCore = new Set()
    for (const c of cards) {
      for (const k of c.links ?? []) {
        if (core.has(c.name)) linkedToCore.add(k.to)
        if (core.has(k.to)) linkedToCore.add(c.name)
      }
    }
    for (const c of inside) {
      const isCore = core.has(c.name) || linkedToCore.has(c.name)
      const onlyOneState = c.entries.length === 1
      if (!isCore && onlyOneState && !(c.links ?? []).length) {
        readings.push({
          id: `narr_core_${arc.id}_${c.id}`,
          name: `叙事·脱离核心（${arc.id}·${c.name}）`,
          level: '肿块',
          anchor: { paras: [c.establishedAt, c.establishedAt], para: c.establishedAt },
          value: { arc: arc.id, card: c.name, kind: c.kind },
          note: `${c.kind}卡「${c.name}」出现在段 ${arc.from}–${arc.to}，但它跟这一层的核心（${[...core].slice(0, 3).join('、')}）没有连边、` +
            '也没有后续状态——按作者 1.2 三是，这就是游离在文章之外的多余「肿块」。',
          basis: '作者 2026-12-08：一切围绕本层核心并向上层核心收束；脱离的成分为肿块',
        })
      }
    }
  }

  return { readings, notes }
}
