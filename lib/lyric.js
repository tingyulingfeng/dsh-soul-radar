/**
 * 抒情（作者 2026-12-09 写完 2.1，2.2 只开了一句）：
 *
 * 抒情不属于任何「线」和「卡」，但影响读者对抒情对象的认知与认同。
 * 工具只报事实、不下判决——三档（好/一般/差）与递进/反转的强度门槛，
 * **留一个口子给「阅读体验」**：现在一律标 `待阅读体验判`，等那一章写完再填。
 *
 * 事实包括：
 *   · 位置：冲顶前 / 探底前 / 高潮后余韵 / 结束段 / 其他
 *   · 对象是不是本单元核心
 *   · 抒情对象此前有没有印象（卡组有没有交代过）
 *   · 同一对象的抒情序列：首末方向、首末强度、中间有没有减弱
 */

const near = (a, b, n = 5) => Math.abs(Number(a) - Number(b)) <= n

export function judgeLyric({ lyrics = [], nodes = [], arcs = [], units = [], cards = [], atmos = [], paraCount = 0, bodyRows = [] } = {}) {
  const readings = []
  const notes = []
  const curves = (atmos?.pointsDense ?? []).map((p) => ({ para: Number(p.para), v: Number(p.v) }))
  const cells = (units.length ? units : arcs).map((c) => ({ id: c.id, from: Number(c.from), to: Number(c.to) }))
  const unitOf = (para) => cells.find((c) => para >= c.from && para <= c.to) ?? null
  const nodeOf = (para) => nodes.find((n) => near(n.para, para, 2)) ?? null
  const slopeAt = (para, k = 2) => {
    const i = curves.findIndex((p) => p.para === para)
    if (i < k) return 0
    return (curves[i].v - curves[i - k].v) / k
  }
  const accelAt = (para) => slopeAt(para, 2) - slopeAt(Math.max(1, para - 2), 2)

  const impressionOf = (object, para) => {
    const name = String(object ?? '').trim()
    if (!name) return null
    const c = (cards ?? []).find((x) => String(x.name ?? '').trim() === name)
    if (!c) return false
    const first = Number(c.establishedAt ?? c.entries?.[0]?.para)
    return Number.isFinite(first) && first < para
  }

  for (const ly of lyrics ?? []) {
    const para = Number(ly.para)
    const u = unitOf(para)
    const n = nodeOf(para)
    const slope = slopeAt(para)
    const accel = accelAt(para)
    let position = '其他'
    const tailStart = paraCount ? Math.max(1, Math.ceil(paraCount * 0.9)) : Infinity
    if (para >= tailStart) position = '结束段'
    else if (n?.kind === '峰' && para <= Number(n.para)) position = '冲顶前'
    else if (n?.kind === '谷' && para <= Number(n.para)) position = '探底前'
    else if (slope > 0 && accel > 0) position = '冲顶前'
    else if (slope < 0 && accel < 0) position = '探底前'
    else if (n?.kind === '峰' && para > Number(n.para) && para - Number(n.para) <= 5) position = '高潮后余韵'
    else if (slope < 0) position = '高潮后余韵'

    const core = u ? nodes.find((x) => x.para >= u.from && x.para <= u.to)?.core : null
    const coreNames = new Set()
    if (core) {
      const push = (s) => {
        if (!s) return
        const m = String(s).match(/「([^」]+)」/)
        coreNames.add(m ? m[1] : String(s))
      }
      push(core.role)
      for (const e of core.events ?? []) push(e)
      for (const s of core.scenes ?? []) push(s)
    }
    const object = String(ly.object ?? '').trim()
    const inCore = coreNames.size && object ? coreNames.has(object) : null
    const hasImpression = object ? impressionOf(object, para) : null

    readings.push({
      id: `lyric_${readings.length + 1}`,
      name: `抒情·${object || '（未写对象）'}`,
      para,
      unit: u?.id ?? null,
      value: {
        view: ly.view ?? null,
        dir: Number(ly.dir ?? 0),
        strength: Number(ly.strength ?? 0),
        position,
        inCore,
        impression: hasImpression,
      },
      level: '待阅读体验判（多读/少读，量待调）',
      note: [
        `位置：${position}`,
        inCore === false ? `对象不是本单元核心（核心：${[...coreNames].join('、') || '未标'}）` : null,
        hasImpression === false ? '抒情对象此前没有交代——读者还不认识它' : null,
        ly.view ? `视角：${ly.view}` : null,
      ].filter(Boolean).join('；') + '。最终落到注意力分配（这里多一点、那里少一点），不是「注意/不注意」的开关；量等实测再调。',
      basis: '作者 2026-12-09：抒情 2.1 作者自述；三档由阅读体验定',
    })
  }


  // 读者模拟（作者 2026-12-09 写完 2.2）：不抬氛围、不一锤定音，靠共情让读者产生波动；
  // 更适合「情绪不明朗」时用。这里只报事实，好坏仍留给阅读体验。
  for (const ly of lyrics ?? []) {
    if (String(ly.view ?? '') !== '读者模拟') continue
    const para = Number(ly.para)
    const object = String(ly.object ?? '').trim()
    const textOf = (p) => String((bodyRows ?? []).find((r) => Number(r.para) === p)?.text ?? '')
    const p3 = [para - 2, para - 1, para + 1].filter((p) => p >= 1)
    const vals = curves.filter((c) => p3.includes(c.para)).map((c) => c.v).concat([curves.find((c) => c.para === para)?.v ?? 0])
    const spread = Math.max(...vals) - Math.min(...vals)
    const unclear = spread <= 1 // 近处曲线几乎没动 = 情绪不明朗
    const prior = (bodyRows ?? []).filter((r) => Number(r.para) < para)
    const mentionedBefore = object ? prior.some((r) => String(r.text ?? '').includes(object)) : false
    const c = (cards ?? []).find((x) => String(x.name ?? '').trim() === object)
    const firstState = Number(c?.establishedAt ?? c?.entries?.[0]?.para)
    const isNew = Number.isFinite(firstState) ? firstState >= para : true
    const len = textOf(para).length
    readings.push({
      id: `lyric_sim_${readings.length + 1}`,
      name: `抒情·读者模拟·${object || '（未写对象）'}`,
      para,
      value: { unclear, spread, mentionedBefore, isNew, len },
      level: '待阅读体验判（多读/少读，量待调）',
      note: [
        unclear
          ? '位置：情绪不明朗（近处曲线几乎没动）——符合「读者模拟」的适用时机'
          : '位置：这一段附近曲线本来就在大幅变化——读者模拟更适合情绪不明朗时用，这里可能不是最佳位置',
        isNew && !mentionedBefore
          ? '对象：此前的段落里没出现过它——新对象直接抒情，读者还没有可共情的基础'
          : isNew
            ? '对象：正文此前提到过名字，但没有状态记录——算「预热过、未落地」'
            : '对象：此前已经出现过',
        len >= 400 ? `这一段 ${len} 字——偏长，背景式抒情一次性倾倒的风险高（读者会略过）` : null,
      ].filter(Boolean).join('；') + '。',
      basis: '作者 2026-12-09 写完 2.2：读者模拟靠共情产生情绪波动，适合情绪不明朗时；新角色登场前先预热',
    })
  }

  // 同一对象的序列：首末方向 + 强度 + 中间减弱
  const byObject = new Map()
  for (const ly of lyrics ?? []) {
    const k = String(ly.object ?? '').trim()
    if (!k) continue
    if (!byObject.has(k)) byObject.set(k, [])
    byObject.get(k).push({ para: Number(ly.para), dir: Number(ly.dir ?? 0), strength: Number(ly.strength ?? 0) })
  }
  for (const [object, list] of byObject) {
    if (list.length < 2) continue
    list.sort((a, b) => a.para - b.para)
    const first = list[0]
    const last = list[list.length - 1]
    let dips = 0
    for (let i = 1; i < list.length; i += 1) if (list[i].strength < list[i - 1].strength) dips += 1
    const dirKind = first.dir === last.dir ? '递进' : '反转'
    const raised = last.strength > first.strength
    readings.push({
      id: `lyric_seq_${readings.length + 1}`,
      name: `抒情序列·${object}`,
      para: first.para,
      value: { points: list.length, first, last, dirKind, dips, raised },
      level: '待阅读体验判（多读/少读，量待调）',
      note: `共 ${list.length} 次；首末方向${dirKind}（${first.dir}→${last.dir}）；` +
        `强度 ${first.strength}→${last.strength}（${raised ? '末次更高' : '末次没抬起来'}）；` +
        `中间减弱 ${dips} 次。最终落到注意力分配（多一点/少一点），量待实测调整。`,
      basis: '作者 2026-12-09：方向同=递进、方向反=反转，末次强度必须大大超过首次（门槛由阅读体验定）',
    })
  }
  if (!(lyrics ?? []).length) notes.push('标注里没有 lyric 这一栏：抒情只报事实，没有标注就不判（不是没有抒情）。')
  return { readings, notes }
}
