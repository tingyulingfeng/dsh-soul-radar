/**
 * 单元故事的边界合并（作者 2026-12-08 的口径）：
 *
 *   初读按章切开之后，**在章节开头找单元故事的起始点、在章节末尾找结束点**；
 *   能找到的标出来（`startsUnit` / `endsUnit`）。
 *   倒叙、插叙要特别标注（`flashback`），它们不按章序推进时间。
 *   一般情况下：以第一个起始点作为开头，按相邻的「始—末」合并成一个单元故事。
 *
 * 这个模块只做合并与校验，不做信号识别——起始/结束是读出来的判断，不是词表能推的。
 * 工具负责：合并、报告边界估算（找不到的信号）、把倒叙单独列出来。
 */

/** @param {Array<{from:number,to:number,startsUnit?:boolean,endsUnit?:boolean,flashback?:boolean,summary?:string}>} chapters */
export function mergeUnits(chapters = []) {
  const chs = (chapters ?? [])
    .map((c) => ({
      from: Number(c.from),
      to: Number(c.to),
      startsUnit: Boolean(c.startsUnit),
      endsUnit: Boolean(c.endsUnit),
      flashback: Boolean(c.flashback),
      summary: String(c.summary ?? ''),
    }))
    .filter((c) => Number.isFinite(c.from) && Number.isFinite(c.to) && c.to >= c.from)
    .sort((a, b) => a.from - b.from)

  const units = []
  const notes = []
  if (!chs.length) return { units, notes }

  // 倒叙 / 插叙：不参与时间线合并，单独列出来（它们仍属于某个单元故事的内容）
  const flashbacks = chs.filter((c) => c.flashback)
  if (flashbacks.length) {
    notes.push(`倒叙/插叙 ${flashbacks.length} 章（${flashbacks.map((c) => `${c.from}–${c.to}`).join('、')}）——` +
      '时间不按章序，合并时跳过它们的时间位置，只算内容归属。')
  }

  const linear = chs.filter((c) => !c.flashback)
  const starts = linear.filter((c) => c.startsUnit)
  if (!starts.length) {
    notes.push('没有找到任何起始点：无法按始末合并，只能退回固定跨度（默认每 10 章）并标「边界估算」。')
    const span = 10
    for (let i = 0; i < linear.length; i += span) {
      const seg = linear.slice(i, i + span)
      units.push({
        id: `u${units.length + 1}`,
        from: seg[0].from,
        to: seg[seg.length - 1].to,
        chapters: seg,
        confidence: '估算',
        why: '没有起始点，按每 10 章切',
      })
    }
    return { units, notes }
  }

  let cur = null
  for (const ch of linear) {
    if (ch.startsUnit) {
      if (cur) {
        // 上一个单元没找到结束点：收在它前一章
        cur.why = `${cur.why}；没有结束点，收在单元起始点的前一章`
        units.push(cur)
      }
      cur = {
        id: `u${units.length + 1}`,
        from: ch.from,
        to: ch.to,
        chapters: [ch],
        confidence: '有起始点',
        why: `起始点：段 ${ch.from}`,
      }
      continue
    }
    if (!cur) continue
    cur.chapters.push(ch)
    if (ch.endsUnit) {
      cur.to = ch.to
      cur.confidence = '有始有末'
      cur.why = `${cur.why}；结束点：段 ${ch.to}`
      units.push(cur)
      cur = null
    } else {
      cur.to = ch.to
    }
  }
  if (cur) {
    cur.why = `${cur.why}；没有结束点，收在末章`
    cur.confidence = '缺结束点'
    units.push(cur)
  }

  return { units, notes }
}
