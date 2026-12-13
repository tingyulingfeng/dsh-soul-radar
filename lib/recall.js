/**
 * 回看清单（借鉴 Attention Residuals 的「选择性回看」，作者 2026-12-08 采纳）：
 *
 * 单元不必等权继承前文——它只需要回看「跟本单元有关的那几处」：
 *   · 本单元里出现的卡，第一次交代在哪一段（在单元前面 → 回看）
 *   · 本单元回收的伏笔，埋点在哪一段（在单元前面 → 回看）
 *   · 本单元的线转向点，最早出现的段（在单元前面 → 回看）
 *
 * 这和「块间传摘要、块内回原文」是一套：摘要（章/单元摘要）负责指路，
 * 回看清单负责告诉 DSH「精读时该翻哪一页」。
 */

export function buildRecallList({ units = [], cards = [], hooks = [] } = {}) {
  const out = []
  for (const u of units ?? []) {
    const need = []
    const inUnit = (p) => Number(p) >= u.from && Number(p) <= u.to
    // 卡：本单元有状态、但第一次交代在单元之前
    for (const c of cards ?? []) {
      const first = c.establishedAt ?? c.entries?.[0]?.para
      if (!Number.isFinite(Number(first))) continue
      const appears = (c.entries ?? []).some((e) => inUnit(e.para))
      if (appears && Number(first) < u.from) {
        need.push({ para: Number(first), why: `${c.kind}卡「${c.name}」第一次交代` })
      }
    }
    // 伏笔：本单元回收、但埋点在单元之前
    for (const h of hooks ?? []) {
      const plant = Number(h.plant)
      const resolve = Number(h.resolve)
      if (Number.isFinite(resolve) && inUnit(resolve) && Number.isFinite(plant) && plant < u.from) {
        need.push({ para: plant, why: `伏笔埋点（本单元段 ${resolve} 回收）` })
      }
    }
    const uniq = []
    const seen = new Set()
    for (const n of need.sort((a, b) => a.para - b.para)) {
      const k = `${n.para}|${n.why}`
      if (seen.has(k)) continue
      seen.add(k)
      uniq.push(n)
    }
    if (uniq.length) out.push({ unit: u.id, from: u.from, to: u.to, need: uniq })
  }
  return out
}
