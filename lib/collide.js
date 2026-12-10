/**
 * 碰撞表（作者 2026-12-09 提出，先做原型）：
 *
 * 把不同维度的读数摆在同一个位置上比——**只报方向相反的**，一致的不报。
 * 碰撞的信息量在冲突里；一致的两个维度说明不了什么。
 *
 * v1 只碰现有维度（抒情、阅读体验写完后再加）：
 *   ① 线 × 节点     峰的位置线在往下 / 谷的位置线在往上
 *   ② 线 × 线       同一段两条线的转向方向相反
 *   ③ 心理 × 氛围   同一段心理点方向和氛围曲线方向相反
 *
 * 门禁：参与碰撞的两边都要是「定」的读数；未定不碰（否则碰出来的是噪声）。
 */

const sign = (n) => (n > 0 ? 1 : n < 0 ? -1 : 0)
const at = (map, para) => map.get(Number(para)) ?? 0

/**
 * @param {object} ctx
 * @param {Array} ctx.lines    linesR.lines（有 pointsDense）
 * @param {Array} ctx.psych   心理读数（有 para/dir）
 * @param {Array} ctx.nodes   节点（有 para/kind）
 * @param {number} ctx.paraCount
 */
export function collide({ lines = [], psych = [], nodes = [], paraCount = 0 }) {
  const out = []
  // 氛围曲线按段取方向
  const atmos = lines.find((l) => l.id === 'line-atmos' && l.status === '定')
  const atmosDir = new Map()
  if (atmos?.pointsDense?.length) {
    const ps = atmos.pointsDense
    for (let i = 1; i < ps.length; i += 1) atmosDir.set(Number(ps[i].para), sign(ps[i].v - ps[i - 1].v))
  }

  // ① 线 × 节点：峰处下沉 / 谷处上扬
  for (const n of nodes ?? []) {
    const d = at(atmosDir, n.para)
    if (n.kind === '峰' && d < 0) {
      out.push({
        paras: [n.para, n.para],
        kind: '峰与走向相反',
        a: { dim: '节点', desc: `段 ${n.para} 标高为峰`, dir: 1 },
        b: { dim: '氛围线', desc: `但这一段在往下（${d}）`, dir: d },
        note: '峰是「相对周围最高」，可它自己这一步在跌——这是「高处不胜寒」还是峰值标错了，要你看。',
      })
    }
    if (n.kind === '谷' && d > 0) {
      out.push({
        paras: [n.para, n.para],
        kind: '谷与走向相反',
        a: { dim: '节点', desc: `段 ${n.para} 标为谷`, dir: -1 },
        b: { dim: '氛围线', desc: `但这一段在往上（${d}）`, dir: d },
        note: '已经到底了却还在升——可能是「最低点之后立刻回暖」，也可能是谷标在了回升段。',
      })
    }
  }

  // ② 线 × 线：同一段转身相反
  const byPara = new Map()
  for (const l of lines ?? []) {
    if (l.status !== '定' || !l.abstraction?.turns?.length) continue
    for (const t of l.abstraction.turns) {
      const k = Number(t.para)
      if (!byPara.has(k)) byPara.set(k, [])
      byPara.get(k).push({ line: l.name, dir: sign(t.dir) })
    }
  }
  for (const [para, list] of byPara) {
    if (list.length < 2) continue
    const ups = list.filter((x) => x.dir > 0)
    const downs = list.filter((x) => x.dir < 0)
    if (ups.length && downs.length) {
      out.push({
        paras: [para, para],
        kind: '两条线同段反向',
        a: { dim: '线', desc: `${ups.map((x) => x.line).join('、')} 上扬`, dir: 1 },
        b: { dim: '线', desc: `${downs.map((x) => x.line).join('、')} 下沉`, dir: -1 },
        note: '同一步里一条线在升、一条线在降——这是错位，不是矛盾；错位正是转折常出现的地方。',
      })
    }
  }

  // ③ 心理 × 氛围：同一段方向相反
  for (const p of psych ?? []) {
    const dir = sign(Number(p.dir ?? 0))
    if (!dir) continue
    const d = at(atmosDir, p.para)
    if (d && sign(d) === -sign(dir)) {
      out.push({
        paras: [p.para, p.para],
        kind: '心理与氛围相反',
        a: { dim: '心理', desc: `段 ${p.para} ${p.label ?? p.kind ?? '心理点'} ${dir > 0 ? '上扬' : '下沉'}`, dir },
        b: { dim: '氛围线', desc: `氛围在${d > 0 ? '升' : '降'}`, dir: d },
        note: '心里和场面反着走——可能是「强颜欢笑」这类有意的反差，也可能是心理点标错了位置。',
      })
    }
  }

  // 只留位置在正文范围内的，按幅度排序（这里幅度未给，按段号）
  return out
    .filter((c) => !paraCount || (c.paras[0] >= 1 && c.paras[0] <= paraCount))
    .sort((a, b) => a.paras[0] - b.paras[0])
}
