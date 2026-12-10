/**
 * 卡组延伸链（作者 2026-12-09）：
 *
 * 卡组是一路在补的时间线。相邻两次状态之间，应该是一次「邻近扩展」——
 * 能说清从 A 怎么走到 A'。若两次状态找不到任何共同要素，又不是节点处的有意转折，
 * 就报「跳变」：要么这是两张卡被写成了一张，要么中途换了设定。
 *
 * 依据：Cammarata《Neural Networks Are Already Clean》的「递归泛化」——
 * 概念沿邻近变体不断延伸；延伸断了，是观察者该看的地方。
 */

const STOP = new Set('的了是在和就不都也很有这那个一我他她它们着过又而与其并且或者么什怎之已把被让给对向从没不会能可要很更最太些'.split(''))

function bigrams(text) {
  const s = String(text ?? '').replace(/[\s，。！？；：、""''（）《》…—·,.!?;:"'()<>|]/g, '')
  const out = new Set()
  for (let i = 0; i + 1 < s.length; i += 1) {
    const a = s[i]
    const b = s[i + 1]
    if (STOP.has(a) && STOP.has(b)) continue
    out.add(a + b)
  }
  if (!out.size && s.length === 1) out.add(s)
  return out
}

function sharedCount(a, b) {
  const A = bigrams(a)
  const B = bigrams(b)
  let n = 0
  for (const x of A) if (B.has(x)) n += 1
  return n
}

/** @param {{cards:Array, nodes:Array}} ctx */
export function traceCards({ cards = [], nodes = [] } = {}) {
  const out = []
  const nodeParas = new Set((nodes ?? []).map((n) => Number(n.para)))
  const nearNode = (p) => {
    for (const q of nodeParas) if (Math.abs(q - Number(p)) <= 1) return true
    return false
  }
  for (const c of cards ?? []) {
    const entries = (c.entries ?? []).slice().sort((a, b) => a.para - b.para)
    if (entries.length < 2) continue
    const joints = []
    for (let i = 1; i < entries.length; i += 1) {
      const prev = entries[i - 1]
      const cur = entries[i]
      const n = sharedCount(prev.note, cur.note)
      joints.push({
        from: prev.para,
        to: cur.para,
        shared: n,
        state: n > 0 ? '延伸' : nearNode(cur.para) ? '节点处转开' : '跳变',
      })
    }
    const jumps = joints.filter((j) => j.state === '跳变')
    out.push({
      id: `trace_${c.id ?? c.name}`,
      name: `卡组延伸·${c.name}`,
      kind: c.kind,
      joints,
      jumps,
      level: jumps.length ? '有跳变' : '延伸得下去',
      note: jumps.length
        ? `${c.name} 有 ${jumps.length} 处跳变：${jumps.map((j) => `段 ${j.from}→${j.to}`).join('、')}——两次状态之间找不到共同要素，又不是节点处的有意转折。要么是两张卡被写成了一张，要么中途换了设定；若是有意转折，把它标在节点上。`
        : `${c.name} 的 ${joints.length} 次变化都能追出共同要素——延伸链是连着的。`,
      basis: 'Cammarata《Neural Networks Are Already Clean》的「递归泛化」：概念沿邻近变体延伸；断了就是该看的地方',
    })
  }
  return out
}
