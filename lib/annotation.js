/**
 * Annotation parsing — the boundary between what an agent writes and what the
 * scoring modules read.
 *
 * ## Why this does not reuse the human annotation format
 *
 * Those files were filled by a person, one JSONL line at a time, over a month.
 * They carry what a person needed: stable `id`s to refer back to, a `note` to
 * explain the judgement, `cause_paras`/`carrier` field names, and paragraph
 * numbers typed by hand.
 *
 * An agent writing one JSON blob needs the opposite:
 *
 *   · **No paragraph numbers.** Counting paragraphs is the single most
 *     error-prone thing a model does on a long piece — off by one and every
 *     downstream number is wrong in a way that still looks plausible. So the
 *     only place a position is given is `paras`, where the array order *is* the
 *     paragraph order. Everywhere else the agent quotes the original text and
 *     the tool locates it.
 *
 *   · **No ids, no notes.** They cost tokens and nothing reads them.
 *
 *   · **Short keys.** `s`/`d`/`f`/`t` instead of `strength`/`direction`/
 *     `function`/`dtype`: four keys repeated eighty times is a lot of output.
 *
 *   · **One scalar instead of a vector.** `rel` used to be six 0/1 fields;
 *     the agent now names the dimensions it hits. `tight` used to be a list of
 *     per-step scores; it is now one average. Asking for a vector invites the
 *     model to pad it.
 *
 * The old shapes are still accepted so existing annotations keep working.
 */

import { mergeUnits } from './units.js'
import { descMeasures } from './core.js'

const FUNCTIONS = ['交代', '铺垫', '蓄势', '转折', '释放', '回收', '留白', '安抚']
// 作者 2026-11-13 给的描写对象分类（「描述」依据的开头：景、物、人、事、心理、环境）。
// 这不是为了数「写了几个角度」——分类本身就是判法：每一类的「好」标准不一样
// （声音按台阶、视觉按角度、心理按台阶）。所以少了哪一类不是问题，标错类才判不准。
//
// 「无」是第七项，不是作者列的，是实测逼出来的：一篇 88 段的短篇里，纯叙述（对话、
// 时间标记、信息交代）占了 27 段。那些段没有描写对象，不是分类失败。第一版把它们塞进
// 「其他」，于是「其他」成了三成内容的大杂烩——现在分开：没描写标「无」，有描写却归不了类
// 才是真的判错了。
const DTYPES = ['景', '物', '人', '事', '心理', '环境', '无']
// 旧标注里的值仍然认，读进来就换成新值，免得已有标注意外报废。
const DT_ALIASES = { 角色: '人', 事件: '事' }
const ORDER_VALUES = ['正叙', '倒叙', '插叙', '乱序']
const ORIGIN_VALUES = ['天然', '后加']
const FORMS = ['直接终结', '首尾相连']
const TRENDS = ['顺势', '反转', '留白']
const REL_DIMS = ['time', 'place', 'person', 'event', 'process', 'item']

// 心理五类（作者 2026-12-01 写完 4.1~4.4.3）：直接 / 间接 / 幻觉 / 错觉 / 侧写。
// 旧的「心理是台阶」口径已推翻——五类不是高低，是做法，判法完全不同。
const PSYCH_KINDS = ['直接', '间接', '幻觉', '错觉', '侧写']
const INSERT_POINTS = ['结果之后', '结果之前', '背景之前']
const ANCHOR_TYPES = ['常识型', '共识型', '不明']
const HALLUC_FORMS = ['无中生有', '否认现实']
const DEVICE_KEYS = ['inner', 'pov', 'micro']
// 底账卡：和「线」同级、但管的是「本来是什么」（底账），不是「怎么变」（曲线）。
// 作者 2026-12-01 的口径：卡不是线的一部分，是底层规则。类型：
//   角色 / 背景 / 设定 / 事件 / 伏笔 / 关系 / 道具 / 意象 / 环境
// 又补：**卡也不是静态的**——卡要随时填补，所以一张卡是「第一次交代 + 之后一次次补」的时间线。
//
// 为什么这些是卡不是线（作者 2026-12-01 亲口分的）：
//   · 关系 / 互动网络 → 卡（关系卡），不是线
//   · 环境 → 卡（环境卡），因为并不是全文连贯的
//   · 意象 → 卡（意象卡），不能当线看
//   · 伏笔 → 不是贯穿全文的线，有长有短，放在故事 / 剧情段 / 段落群那一层读
// 再补两条（同样是结构性的）：
//   · **事件卡不是「一个事件一张」，而是分类建卡**：一卡一类，同类的一次次发生记在卡的时间线上
//   · **卡与卡之间要建网络**：同类之间、不同类之间（事件↔角色↔道具↔背景…）都要连
// 作者 2026-12-03：世界背景是**卡组**、不是波动线；它是所有背景类卡组里的**地基**，
// 其他背景卡组之间平级、没有从属关系。
const CARD_KINDS = ['角色', '世界背景', '背景', '设定', '事件', '伏笔', '关系', '道具', '意象', '环境']
/** 卡与卡之间连边的类型：谁导致谁、谁参与谁、谁用了谁、谁和谁是一路的、谁和谁成对照。 */
const CARD_LINK_KINDS = ['因果', '参与', '使用', '关联', '对照']

// 线的名字（作者 2026-12-01 划定的那几条，贯穿全文的才有资格叫线）。
const LINE_NAMES = ['剧情', '氛围', '心理', '角色', '暗线', '逻辑', '时间']

const isNum = (x) => typeof x === 'number' && Number.isFinite(x)
const asNum = (x) => (isNum(x) ? x : Number(x))
const paras = (x) => {
  if (x == null) return []
  if (Array.isArray(x)) return x.map(Number).filter(Number.isFinite)
  if (typeof x === 'number') return [x]
  if (typeof x === 'object') return paras(x.paras)
  return []
}

/** Strip punctuation and whitespace so a quote survives small transcription drift. */
const normalize = (s) =>
  String(s ?? '').replace(/[\s，。！？；：、""''（）《》…—·,.!?;:"'()<>]/g, '')

/**
 * Locate a quoted passage in the body.
 *
 * Returns the paragraph number, or a problem string explaining why it could not
 * be located. Ambiguity is an error rather than a guess: silently picking the
 * first match would put the annotation in the wrong place and every derived
 * number would be wrong while still looking reasonable.
 *
 * Matching is tried verbatim first, then with punctuation and whitespace
 * stripped. An agent copying from its own reading drops the occasional comma;
 * failing over that would be pedantic, but matching *loosely* enough to accept a
 * paraphrase would defeat the purpose — the quote is the only thing tying the
 * judgement to a position.
 */
function locate(quote, bodyRows) {
  const raw = String(quote ?? '').trim()
  if (!raw) return { error: '引用的原文是空的' }

  const exact = bodyRows.filter((r) => String(r.text ?? '').includes(raw))
  if (exact.length === 1) return { para: exact[0].para }
  if (exact.length > 1) {
    // 别让人回去试第三次：直接告诉他要抄哪一段的哪个片段（uniqueQuote 本来就有）。
    // 「多抄几个字」这种提示，在 1,000 段的稿子上等于让人自己再找一遍（2026-11-14 实测）。
    const sugg = exact
      .slice(0, 3)
      .map((h) => {
        const q = uniqueQuote(bodyRows, h.para)
        return q ? `段${h.para}→「${q}」` : `段${h.para}→（整段也唯一不了，换一处引用）`
      })
      .join('；')
    return {
      error:
        `「${raw.slice(0, 16)}」在 ${exact.length} 段里都出现（段 ${exact.map((h) => h.para).join('、')}）——` +
        `要指哪一段，就抄那个能唯一定位的片段：${sugg}`,
    }
  }

  const flat = normalize(raw)
  if (flat.length >= 4) {
    const loose = bodyRows.filter((r) => normalize(r.text).includes(flat))
    if (loose.length === 1) return { para: loose[0].para, loose: true }
    if (loose.length > 1) {
      return {
        error: `「${raw.slice(0, 16)}」（去掉标点后）在 ${loose.length} 段里都出现（段 ${loose.map((h) => h.para).join('、')}）——多抄几个字`,
      }
    }
  }

  return {
    error: `正文里找不到「${raw.slice(0, 20)}」——请照抄原文，不要改写或概括`,
  }
}

/**
 * A field that should be a paragraph position: either a quoted passage (located
 * against the body) or an explicit number (the old format).
 */
function pos(value, at, bodyRows, c) {
  if (value == null) return null
  // The old format nests positions: `{paras:[5]}`. Unwrap before deciding.
  if (value && typeof value === 'object') {
    const list = paras(value)
    if (list.length) return list[0]
    return null
  }
  // The old files also write ranges as text: `"6-8"` means paragraph 6.
  if (typeof value === 'string' && /^\d+(\s*[-–]\s*\d+)?$/.test(value.trim())) {
    return parseInt(value, 10)
  }
  if (isNum(asNum(value))) return asNum(value)
  const { para, error } = locate(value, bodyRows)
  if (error) {
    c.problems.push(`${at}：${error}`)
    return null
  }
  return para
}

/** Same, but for a list of positions. */
function positions(value, at, bodyRows, c) {
  if (value == null) return []
  // 空字符串 = 没给（作者 2026-12-08：缺哪一环要能被表达出来，不能被当成第 0 段）
  if (typeof value === 'string' && !value.trim()) return []
  const list = Array.isArray(value) ? value : [value]
  return list
    .filter((v) => !(typeof v === 'string' && !v.trim()))
    .map((v, i) => pos(v, `${at}[${i}]`, bodyRows, c))
    .filter((n) => n != null)
}

/** Collect field-level problems with a path the agent can act on. */
function checker() {
  const problems = []
  return {
    problems,
    range(v, path, lo, hi) {
      if (!isNum(v)) problems.push(`${path}：应该是数字，收到 ${JSON.stringify(v)}`)
      else if (v < lo || v > hi) problems.push(`${path}：${v} 超出范围 ${lo}~${hi}`)
    },
    oneOf(v, path, allowed) {
      if (!allowed.includes(v)) {
        problems.push(`${path}：「${v}」不是合法值，只能是 ${allowed.join(' / ')}`)
      }
    },
  }
}

// ── carriers: the 判法 of a description ────────────────────────
//
// Same question — "did the feeling land" — but the landing place is judged two
// different ways, and the author was explicit about which is which:
//
//   声音  台阶 拟声词 → 直接互动 → 细节+比喻
//   心理  台阶 直接下结论 → 生理反应 → 潜意识错觉（第三级可选）
//   视觉  菜单 颜色 / 光影 / 主观感受 —— 并列，「第三级不一定更好」
//   音乐  特殊 时间→空间翻译不了，只能命名曲名或大幅旁敲侧击
//
// So a level on 视觉 is not a low-quality judgement, it is the wrong kind of
// number: there is no third step to be better than the second. Refusing it is
// more useful than accepting whatever the agent meant by `level: 3`.

const CHAN_ALIASES = { 声: '声音', 视: '视觉', 心: '心理', 乐: '音乐' }

/** A step index from a number or the step's own name. */
function parseLevel(v, levels, at, c, chan) {
  if (v == null) return null
  if (typeof v === 'string') {
    const s = v.trim()
    const i = levels.indexOf(s)
    if (i >= 0) return i + 1
    if (/^\d+$/.test(s)) {
      const n = Number(s)
      if (n >= 1 && n <= levels.length) return n
      c.problems.push(`${at}：${chan}只有 ${levels.length} 级，没有第 ${n} 级`)
      return null
    }
    c.problems.push(
      `${at}：「${s}」不是${chan}的级名。级名是 ${levels.join(' → ')}，也可以写 1~${levels.length}`,
    )
    return null
  }
  const n = asNum(v)
  if (!Number.isFinite(n)) {
    c.problems.push(`${at}：应该是数字或级名，收到 ${JSON.stringify(v)}`)
    return null
  }
  if (n < 1 || n > levels.length) {
    c.problems.push(`${at}：${chan}只有 ${levels.length} 级，没有第 ${n} 级`)
    return null
  }
  return Math.round(n)
}

/** The menu items a description used; order carries no meaning. */
function parseAngles(v, allowed, at, c, chan) {
  if (v == null) return []
  const list = Array.isArray(v) ? v : String(v).split(/[\s,，、/|]+/)
  const out = []
  for (const raw of list) {
    const s = String(raw).trim()
    if (!s) continue
    // Accept a prefix so 「颜」 or 「光影」 both land: the agent is naming what it
    // saw, not reciting a vocabulary.
    const hit = allowed.find((a) => a === s || a.startsWith(s) || s.startsWith(a))
    if (!hit) {
      c.problems.push(`${at}：「${s}」不是${chan}的角度。角度是 ${allowed.join(' / ')}`)
      continue
    }
    if (!out.includes(hit)) out.push(hit)
  }
  return out
}

/**
 * Read the optional 判法 of one carrier row.
 *
 * Anything absent returns `{}` — an unmarked carrier is not an error, it just
 * keeps the older reading (落在没落住). Marking it half-way *is* an error,
 * because a channel without its level/angles cannot be judged at all.
 */
function readMeasure(r, at, c) {
  const table = descMeasures().channels ?? {}
  const raw = r.chan ?? r.channel ?? r['判法']
  if (raw == null || String(raw).trim() === '') return {}

  const chan = CHAN_ALIASES[String(raw).trim()] ?? String(raw).trim()
  const spec = table[chan]
  if (!spec) {
    c.problems.push(
      `${at}.chan：「${chan}」不在判法表里。现在能标的是 ${Object.keys(table).join(' / ')}——` +
        '标不上就别标，不标只是不进判法这把尺子，落住率照旧算',
    )
    return {}
  }

  // 被取代的判法（心理）：硬拒，而不是当成「特殊」混过去。
  // 心理在 0.5.8 改成了五类形态，挂在承载物上的「心理台阶」会判成错的那把尺子。
  if (spec.superseded) {
    c.problems.push(
      `${at}.chan：${chan} 的判法已经改掉了——现在是「${spec.superseded}」。` +
        '心理不要挂在承载物上，改在顶层 `psych` 里标：' +
        '直接 / 间接 / 幻觉 / 错觉 / 侧写各一条，每条给 `at`（引原文）和该类自己的字段。',
    )
    return {}
  }

  const measure = spec.measure
  const hasLevel = (r.level ?? r.lv) != null
  const hasAngles = (r.angles ?? r['角度']) != null

  if (measure === '台阶') {
    if (hasAngles) {
      c.problems.push(
        `${at}.angles：${chan}是「台阶」判法，没有「角度」这回事——` +
          `给级数（${spec.levels.join(' → ')}），或者直接写级的名字`,
      )
      return {}
    }
    const rawLevel = r.level ?? r.lv
    if (rawLevel == null) {
      c.problems.push(
        `${at}.level：${chan}是台阶判法，要给级数 1~${spec.levels.length}` +
          `（${spec.levels.join(' → ')}），或者直接写级的名字`,
      )
      return {}
    }
    // parseLevel reports its own problem (wrong name, out of range); adding the
    // generic "give a level" on top would bury the specific one.
    const level = parseLevel(rawLevel, spec.levels, `${at}.level`, c, chan)
    return level == null ? {} : { chan, level }
  }

  if (measure === '菜单') {
    if (hasLevel) {
      c.problems.push(
        `${at}.level：${chan}是「菜单」判法，没有级数这回事——` +
          `${spec.angles.join(' / ')} 是并列的，第三级不一定更好。` +
          '要标就列你用了哪几个角度（angles）',
      )
      return {}
    }
    const rawAngles = r.angles ?? r['角度']
    if (rawAngles == null) {
      c.problems.push(
        `${at}.angles：${chan}是菜单判法，要列用了哪几个角度（${spec.angles.join(' / ')}），一个也行`,
      )
      return {}
    }
    const angles = parseAngles(rawAngles, spec.angles, `${at}.angles`, c, chan)
    return angles.length ? { chan, angles } : {}
  }

  // 特殊：不是台阶也不是菜单——它不比高低，只报做法。理由按项写在 rules.json 的 `reject`，
  // 因为音乐（时间→空间翻译不了）和角色（类比联系为总判据）的理由完全不同。
  const rejectWhy = spec.reject ?? `它不比高低，只报做法（${(spec.ways ?? []).join(' / ')}）`
  if (hasLevel || hasAngles) {
    c.problems.push(`${at}：${chan} 是特殊判法——${rejectWhy}，别写 level / angles`)
    return {}
  }
  const way = r.way != null ? String(r.way).trim() : undefined
  if (way && spec.ways && !spec.ways.includes(way)) {
    c.problems.push(`${at}.way：「${way}」不是${chan}的做法，只能是 ${spec.ways.join(' / ')}`)
    return {}
  }
  return { chan, way }
}

// ── paragraphs ────────────────────────────────────────────────

// The eight functions and the six description categories all have distinct first
// characters, which is what makes the four-character token possible:
//   交代/铺垫/蓄势/转折/释放/回收/留白/安抚 → 交 铺 蓄 转 释 回 留 安
//   景/物/人/事/心理/环境/无               → 景 物 人 事 心 环 无
// 角 and 其 are still parsed: they are the retired 角色/其他, and an old file
// should read instead of failing.
const FN_BY_CHAR = Object.fromEntries(FUNCTIONS.map((f) => [f[0], f]))
const DT_BY_CHAR = { ...Object.fromEntries(DTYPES.map((d) => [d[0], d])), 角: '人' }

/** One paragraph as `<strength><direction><function><dtype>[!]`. */
const TOKEN = /^([123])([+\-0])([交铺蓄转释回留安])([景物人事心环无角其])(!)?$/

/**
 * Read the compact string form: `"2+铺环 1+蓄心 3-释心!"`.
 *
 * This exists purely because of size. Writing 88 paragraphs as objects costs
 * ~2900 characters; as four-character tokens it costs ~440. The agent is being
 * asked to produce this from reading, not to be pretty, and the difference is
 * the difference between fitting in a reply and not.
 *
 * The trade-off is that a short code has no redundancy, so mistakes are silent
 * unless checked. Hence: the token count must match the paragraph count exactly,
 * and every token is validated. A dropped paragraph fails loudly.
 */

/**
 * 群级标注（作者 2026-12-06：能不能按段落群切 token）：
 * 给了 groups 且 token 数正好等于群数时，一个 token 代表**一整群**，
 * 展开成段级行（群内每段同值），报告里注明「群级分辨率」。
 *
 * 两遍法：第一遍群级粗标；第二遍只对候选群（峰/谷/转折所在群）逐段标。
 */

/**
 * 卡组账本（作者 2026-12-06 对齐小艺「没有持久化」）：
 * 上一次输出的 anchors.cards 可以直接作为这次的 \`ledger\` 传回来，
 * 按卡名合并：旧状态保留、新状态追加、按段号去重排序。追加，不覆盖。
 */
function mergeLedger(ledger, cards) {
  const byName = new Map()
  const put = (c) => {
    const key = String(c.name ?? '').trim()
    if (!key) return
    const cur = byName.get(key) ?? { ...c, states: [] }
    const rawStates = c.states ?? [
      ...(c.at != null || c.quote != null ? [{ at: c.at ?? c.quote, state: c.state ?? c.note ?? '' }] : []),
      ...(c.fills ?? []),
    ]
    cur.states.push(...rawStates.map((s) => ({
      para: Number(s.para ?? s.at ?? 0) || undefined,
      at: s.at ?? undefined,
      state: String(s.state ?? s.note ?? ''),
      quote: String(s.quote ?? ''),
    })).filter((s) => s.para > 0 || s.at))
    byName.set(key, cur)
  }
  for (const c of ledger ?? []) put(c)
  for (const c of cards ?? []) put(c)
  return [...byName.values()].map((c) => {
    const seen = new Set()
    c.states = c.states
      .sort((x, y) => x.para - y.para)
      .filter((s) => {
        const k = String(s.para ?? s.at ?? '') + '|' + String(s.state ?? s.note ?? '')
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
    return c
  })
}

function expandGroupTokens(tokens, groups, c) {
  const out = []
  groups.forEach((g, gi) => {
    const m = TOKEN.exec(tokens[gi])
    if (!m) {
      c.problems.push(`paras[群 ${gi + 1}]：「${tokens[gi]}」格式不对，应该是 强度(1-3)+方向(+/-/0)+功能首字+维度首字`)
      return
    }
    if (m[4] === '其') {
      c.problems.push(`paras[群 ${gi + 1}]：「其」已废弃，请改成 景/物/人/事/心/环 之一`)
      return
    }
    const from = Array.isArray(g) ? Number(g[0]) : Number(g.from);
    const to = Array.isArray(g) ? Number(g[1]) : Number(g.to);
    for (let para = from; para <= to; para += 1) {
      out.push({
        para,
        strength: Number(m[1]),
        direction: m[2] === '+' ? 1 : m[2] === '-' ? -1 : 0,
        function: FN_BY_CHAR[m[3]],
        dtype: DT_BY_CHAR[m[4]],
        joke: m[5] === '!',
        groupLevel: true,
        group: gi + 1,
      })
    }
  })
  return out
}


/** 抒情点：不属于线与卡，单独登记（作者 2026-12-09）。 */
function readLyrics(arr, bodyRows, c) {
  if (!Array.isArray(arr)) { c.problems.push('lyric：应该是数组，每个抒情点一条'); return [] }
  return arr.map((r, i) => {
    const at = `lyric[${i}]`
    if (!r || typeof r !== 'object') { c.problems.push(`${at}：应该是对象`); return null }
    const para = pos(r.at, `${at}.at`, bodyRows, c)
    if (para == null) return null
    const object = String(r.object ?? '').trim()
    if (!object) c.problems.push(`${at}.object：缺对象（这段抒情是在对谁/对什么抒）`)
    const view = r.view == null ? null : String(r.view)
    if (view != null && !['作者自述', '读者模拟'].includes(view)) {
      c.problems.push(`${at}.view：只能是「作者自述」或「读者模拟」`)
    }
    const dir = r.dir == null ? 0 : Number(r.dir)
    const strength = r.strength == null ? 0 : Number(r.strength)
    if (r.strength != null && (!Number.isFinite(strength) || strength < 1 || strength > 5)) {
      c.problems.push(`${at}.strength：1~5 的强度`)
    }
    return { para, object, view, dir, strength }
  }).filter(Boolean)
}

function readParasCompact(text, c, bodyCount) {
  const tokens = text.trim().split(/[\s,，]+/).filter(Boolean)
  if (bodyCount && tokens.length !== bodyCount) {
    c.problems.push(
      `paras：给了 ${tokens.length} 段，正文有 ${bodyCount} 段——每段一个 token，一段都不能少`,
    )
  }
  const out = []
  tokens.forEach((tk, i) => {
    const m = TOKEN.exec(tk)
    if (!m) {
      c.problems.push(
        `paras[${i}]：「${tk}」格式不对，应该是 强度(1-3)+方向(+/-/0)+功能首字+维度首字，例如 2+铺景`,
      )
      return
    }
    // 其 is the retired 其他 — that bin held 31% of a real 88-paragraph piece, which
    // is why the author replaced it with six named categories. Say so instead of
    // decoding it to undefined.
    if (m[4] === '其') {
      c.problems.push(
        `paras[${i}]：「其」（其他）已经废弃，请改成 景/物/人/事/心/环 之一——` +
          `原来塞进「其他」的内容多半是景、物或环境`,
      )
      return
    }
    out.push({
      para: i + 1,
      strength: Number(m[1]),
      direction: m[2] === '+' ? 1 : m[2] === '-' ? -1 : 0,
      function: FN_BY_CHAR[m[3]],
      dtype: DT_BY_CHAR[m[4]],
      joke: m[5] === '!',
    })
  })
  return out
}

/**
 * Array order is paragraph order. `para` is accepted if present (old format)
 * but never required — that is the whole point.
 */
function readParas(arr, c, bodyCount) {
  if (typeof arr === 'string') return readParasCompact(arr, c, bodyCount)

  if (!Array.isArray(arr)) {
    c.problems.push('paras：应该是字符串（四字编码）或数组')
    return []
  }
  // A compact token may also appear as a bare string element, which is what
  // happens when the agent writes ["2+铺环","1+蓄心",...] instead of one string.
  if (arr.length && arr.every((x) => typeof x === 'string')) {
    return readParasCompact(arr.join(' '), c, bodyCount)
  }
  if (bodyCount && arr.length !== bodyCount) {
    c.problems.push(`paras：给了 ${arr.length} 段，正文有 ${bodyCount} 段——一段都不能少`)
  }

  const out = []
  arr.forEach((r, i) => {
    const at = `paras[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return
    }
    // Short keys are the documented form; the long ones stay accepted.
    const strength = asNum(r.s ?? r.strength)
    const direction = asNum(r.d ?? r.direction)
    const fn = r.f ?? r.function
    // Old annotations say 角色 / 事件; the author's own category list says 人 / 事.
    // Rewrite rather than reject — an old file should still read. 「其他」 has no
    // successor: it held 31% of a real piece, so it gets a message, not a guess.
    let dt = r.t ?? r.dtype
    if (dt === '其他') {
      c.problems.push(
        `${at}.t（dtype）：「其他」已经废弃，请改成 景 / 物 / 人 / 事 / 心理 / 环境 之一`,
      )
      dt = null
    } else if (typeof dt === 'string' && DT_ALIASES[dt]) {
      dt = DT_ALIASES[dt]
    }

    c.range(strength, `${at}.s`, 1, 3)
    if (![-1, 0, 1].includes(direction)) c.problems.push(`${at}.d：只能是 -1 / 0 / 1`)
    if (fn != null) c.oneOf(fn, `${at}.f`, FUNCTIONS)
    if (dt != null) c.oneOf(dt, `${at}.t`, DTYPES)

    out.push({
      para: r.para != null ? asNum(r.para) : i + 1,
      strength: Number.isFinite(strength) ? strength : 0,
      direction: [-1, 0, 1].includes(direction) ? direction : 0,
      function: fn,
      dtype: dt,
      joke: r.joke === true,
    })
  })
  return out
}

// ── hooks (foreshadowing) ─────────────────────────────────────

function readHooks(arr, bodyRows, c) {
  if (!Array.isArray(arr)) {
    c.problems.push('hooks：应该是数组，每个伏笔一条')
    return []
  }
  return arr.map((r, i) => {
    const at = `hooks[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return null
    }
    // New form quotes the text; old form carries numbers.
    const plant =
      r.plant ?? r.open ??
      (typeof r.cause === 'string' ? undefined : paras(r.cause)[0]) ??
      paras(r.cause_paras)[0]
    const resolve =
      r.resolve ?? r.close ?? r.payoff ??
      paras(r.effect)[0] ?? paras(r.effect_paras)[0]

    const p = pos(plant, `${at}.plant`, bodyRows, c)
    const q = pos(resolve, `${at}.resolve`, bodyRows, c)
    if (p == null) c.problems.push(`${at}.plant：缺少挖坑（引用埋下它的那句原文）`)
    if (q == null) c.problems.push(`${at}.resolve：缺少填坑（引用回收它的那句原文）`)
    if (p != null && q != null && q < p) {
      c.problems.push(`${at}：填坑在第 ${q} 段，却排在挖坑（第 ${p} 段）之前`)
    }
    // One quality number covers both ends; `combined` is the long-hook score.
    const quality = asNum(r.quality ?? r.combined)
    if (r.quality != null) c.range(quality, `${at}.quality`, 0, 1)
    if (r.combined != null) c.range(asNum(r.combined), `${at}.combined`, 0, 1)

    return {
      plant: p,
      resolve: q,
      cause_quality: r.cause_quality != null ? asNum(r.cause_quality) : (isNum(quality) ? quality : undefined),
      effect_quality: r.effect_quality != null ? asNum(r.effect_quality) : (isNum(quality) ? quality : undefined),
      setup_layers: r.layers != null ? asNum(r.layers) : (r.setup_layers != null ? asNum(r.setup_layers) : undefined),
      combined: r.combined != null ? asNum(r.combined) : (isNum(quality) ? quality : undefined),
    }
  }).filter((x) => x && x.plant != null)
}

// ── carriers ──────────────────────────────────────────────────

function readCarriers(arr, bodyRows, c) {
  if (!Array.isArray(arr)) {
    c.problems.push('carriers：应该是数组，每处情感落地一条')
    return []
  }
  return arr.map((r, i) => {
    const at = `carriers[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return null
    }
    // `at` quotes the sentence that holds the feeling; `what` names the object.
    const atQuote = r.at ?? r.text
    const what = r.what ?? (typeof r.carrier === 'string' ? r.carrier : undefined)
    const paraNum = r.para != null ? asNum(r.para) : null
    const located = paraNum != null ? paraNum : pos(atQuote, `${at}.at`, bodyRows, c)

    if (located == null) {
      c.problems.push(`${at}.at：缺少位置（引用承载住情绪的那句原文）`)
    }
    // The description module requires `carrier` to be a non-empty string and
    // drops rows where it is not — so a boolean here silently reads as "this
    // piece has no carriers".
    const carrierText = String(what ?? atQuote ?? '')
    if (!carrierText) c.problems.push(`${at}.what：缺少承载物是什么`)

    return {
      para: located,
      text: carrierText,
      carrier: carrierText,
      // Optional 判法 (channel + level / angles / way). Absent is fine: the row
      // is still a carrier, it just stays out of the 判法 reading.
      ...readMeasure(r, at, c),
      cause: r.cause != null ? pos(r.cause, `${at}.cause`, bodyRows, c) : undefined,
      ok: r.ok !== false && r.missed !== true,
      reason: r.reason,
    }
  }).filter((x) => x && x.para != null)
}

// ── chains (logic) ────────────────────────────────────────────

function readChains(arr, bodyRows, c) {
  if (!Array.isArray(arr)) {
    c.problems.push('chains：应该是数组，每条逻辑链一条')
    return []
  }
  return arr.map((r, i) => {
    const at = `chains[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return null
    }
    const cause = positions(r.cause, `${at}.cause`, bodyRows, c)
    const effect = positions(r.effect, `${at}.effect`, bodyRows, c)
    // 作者 2026-12-08：核心事件缺哪一环 = 关键信息模糊——所以缺因/果**不能在这里拒收**，
    // 记进 incomplete，交给叙事判法去报；逻辑这一项自己会因为缺环而得分低。
    const incomplete = []
    if (!cause.length) incomplete.push('cause')
    if (!effect.length) incomplete.push('effect')

    const proc = r.process ?? {}
    const setup = positions(r.setup ?? proc.setup, `${at}.setup`, bodyRows, c)
    const middle = positions(r.middle ?? proc.middle, `${at}.middle`, bodyRows, c)
    const extend = positions(r.extend ?? proc.extend, `${at}.extend`, bodyRows, c)

    if (r.order != null) c.oneOf(r.order, `${at}.order`, ORDER_VALUES)
    if (r.origin != null) c.oneOf(r.origin, `${at}.origin`, ORIGIN_VALUES)
    if (r.dressed != null) c.range(asNum(r.dressed), `${at}.dressed`, 0, 1)

    return {
      incomplete,
      cause: { paras: cause },
      effect: { paras: effect },
      process: { setup, middle, extend },
      order: r.order,
      origin: r.origin,
      dressed: r.dressed != null ? asNum(r.dressed) : undefined,
    }
  }).filter(Boolean)
}

// ── theme ─────────────────────────────────────────────────────

function readTheme(obj, bodyRows, c) {
  if (!obj || typeof obj !== 'object') {
    c.problems.push('theme：应该是对象')
    return null
  }
  const hits = obj.hits ?? obj.intersections ?? []
  if (!Array.isArray(hits)) {
    c.problems.push('theme.hits：应该是数组')
    return null
  }
  const intersections = hits.map((h, i) => {
    const at = `theme.hits[${i}]`
    if (!h || typeof h !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return null
    }
    const located = h.para != null
      ? asNum(h.para)
      : pos(h.at ?? h.quote, `${at}.at`, bodyRows, c)
    if (located == null) c.problems.push(`${at}.at：缺少位置（引用明线上同时指向暗线的那句）`)

    const total = asNum(h.total ?? h.fit_total_steps)
    const written = asNum(h.written ?? h.fit_written_steps)
    if (!Number.isFinite(total)) c.problems.push(`${at}.total：缺少总步数（读者要脑补几步）`)
    if (!Number.isFinite(written)) c.problems.push(`${at}.written：缺少已写明步数`)

    // One average instead of a per-step vector: asking for a vector invites
    // padding, and nothing downstream needs the individual values.
    let tight
    if (Array.isArray(h.tight ?? h.fit_tight)) {
      const list = (h.tight ?? h.fit_tight).map(asNum)
      tight = [list.reduce((a, b) => a + b, 0) / list.length]
    } else if (h.tight != null) {
      c.range(asNum(h.tight), `${at}.tight`, 0, 1)
      tight = [asNum(h.tight)]
    } else {
      tight = [1.0]
    }

    // `rel` as a list of dimension names is far easier to write than six 0/1
    // fields, and impossible to get out of order.
    let rel = {}
    if (Array.isArray(h.rel)) {
      if (h.rel.every((x) => typeof x === 'string')) {
        for (const d of REL_DIMS) rel[d] = h.rel.includes(d) ? 1 : 0
      } else {
        REL_DIMS.forEach((d, k) => { rel[d] = asNum(h.rel[k]) || 0 })
      }
    } else if (h.rel && typeof h.rel === 'object') {
      rel = h.rel
    }

    return {
      id: h.id ?? `t${i + 1}`,
      para: located,
      fit_total_steps: Number.isFinite(total) ? total : 0,
      fit_written_steps: Number.isFinite(written) ? written : 0,
      fit_tight: tight,
      rel,
    }
  }).filter(Boolean)

  return { core: obj.core ?? '', intersections }
}

// ── paragraph groups ──────────────────────────────────────────

/**
 * 逻辑链段落群：作者 2026-11-18 要求「描写层数按包含完整逻辑链的段落群来算」，
 * 所以让标注者直接给群里。格式是 `[[起, 止], ...]`，要求：整数、升序、不重叠、覆盖 1..n。
 *
 * 为什么这里允许写段号（别处一律引用原文）：段落群本身就是「哪些段连成一条链」的结构信息，
 * 没有原文片段能表达它；而且写错只影响这一项读数，不会像引用错那样把整份标注映射到别的段。
 */
function readGroups(raw, paraCount, c) {
  if (!Array.isArray(raw)) {
    c.problems.push("groups：应该是数组，每个元素写成 [起, 止] 两个段号，例如 [[1,4],[5,9]]")
    return []
  }
  const out = []
  let last = 0
  for (const [i, g] of raw.entries()) {
    const at = `groups[${i}]`
    if (!Array.isArray(g) || g.length !== 2) {
      c.problems.push(`${at}：要写成 [起, 止] 两个段号`)
      continue
    }
    const a = Number(g[0])
    const b = Number(g[1])
    if (!Number.isInteger(a) || !Number.isInteger(b)) {
      c.problems.push(`${at}：段号要是整数`)
      continue
    }
    if (a < 1 || b < a || b > paraCount) {
      c.problems.push(`${at}：${a}→${b} 越界或倒序（正文 ${paraCount} 段）`)
      continue
    }
    if (a <= last) {
      c.problems.push(`${at}：${a}→${b} 和上一群重叠或乱序（上一群结束在 ${last}）`)
      continue
    }
    out.push([a, b])
    last = b
  }
  if (out.length && (out[0][0] > 1 || last < paraCount)) {
    c.problems.push(`groups：要把第 1 段到第 ${paraCount} 段全部覆盖（现在从 ${out[0][0]} 开始、到 ${last} 结束）`)
  }
  return out
}

// ── chapters：章级脚手架（可选；0.5.15 起独立读） ─────────────
//
// 章只作初读脚手架：章首尾是人为切开的，跨章检索后以段落群为准。
// 这里保留 summary / startsUnit / endsUnit / flashback，供 L1 用；
// 缺章不报错——L1 会降级成整篇一章并标未测。
function readChapters(raw, paraCount, c) {
  if (!Array.isArray(raw)) {
    c.problems.push('chapters：应该是数组，每章一条 {from,to,...}')
    return []
  }
  const n = Math.max(1, Number(paraCount) || 1)
  const out = []
  let last = 0
  for (const [i, ch] of raw.entries()) {
    const at = `chapters[${i}]`
    if (!ch || typeof ch !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      continue
    }
    const from = Number(ch.from)
    const to = Number(ch.to)
    if (!Number.isInteger(from) || !Number.isInteger(to)) {
      c.problems.push(`${at}：from/to 要是整数段号`)
      continue
    }
    if (from < 1 || to < from || to > n) {
      c.problems.push(`${at}：${from}→${to} 越界或倒序（正文 ${n} 段）`)
      continue
    }
    if (from <= last) {
      c.problems.push(`${at}：${from}→${to} 和上一章重叠或乱序（上一章结束在 ${last}）`)
      continue
    }
    out.push({
      id: String(ch.id ?? `ch${i + 1}`),
      from,
      to,
      summary: String(ch.summary ?? ''),
      startsUnit: Boolean(ch.startsUnit),
      endsUnit: Boolean(ch.endsUnit),
      flashback: Boolean(ch.flashback),
      token: String(ch.token ?? ''),
    })
    last = to
  }
  if (out.length && (out[0].from > 1 || last < n)) {
    c.problems.push(`chapters：要把第 1 段到第 ${n} 段全部覆盖（现在从 ${out[0].from} 开始、到 ${last} 结束）`)
  }
  return out
}

// ── ending ────────────────────────────────────────────────────

function readEnding(obj, bodyRows, c) {
  if (!obj || typeof obj !== 'object') {
    c.problems.push('ending：应该是对象')
    return null
  }
  if (obj.form != null) c.oneOf(obj.form, 'ending.form', FORMS)
  if (obj.trend != null) c.oneOf(obj.trend, 'ending.trend', TRENDS)
  for (const k of ['link', 'link_quality', 'setup', 'setup_quality']) {
    if (obj[k] != null) c.range(asNum(obj[k]), `ending.${k}`, 0, 1)
  }
  const last = obj.last ?? obj.last_para
  return {
    form: obj.form,
    trend: obj.trend,
    link_quality: asNum(obj.link_quality ?? obj.link),
    setup_quality: asNum(obj.setup_quality ?? obj.setup),
    last_para: last != null ? pos(last, 'ending.last', bodyRows, c) : undefined,
  }
}

// ── psych：心理（显化）的五类形态 ─────────────────────────────
//
// 一个 `kind` 决定这条记录要交什么字段，别的字段一律不收——和承载物的台阶/菜单
// 是两个道理：写错的形状会让读数落在错的判法上，那比缺一条更糟。
//
//   直接  背景 + 状态展示 + 结果 三段链；`ins` 插入点，`n` 同义展示几次
//   间接  锚定物 + 背景 + 结果；`word` 启动词，`anchor` 常识型/共识型
//   幻觉  `sub` 无中生有/否认现实；`enter` 入幻点、`exit` 破幻点、`fore` 伏笔
//   错觉  没有入幻破幻点；`breach` 被现实击穿的句子，`back` 是否从结果倒推
//   侧写  拆散进剧情线的那些点；`dir`/`lv` 给心理曲线（也是第 2 步抽线的输入）

function readPsych(arr, bodyRows, c) {
  if (!Array.isArray(arr)) {
    c.problems.push('psych：应该是数组，每处心理描写一条')
    return []
  }
  const out = []
  arr.forEach((r, i) => {
    const at = `psych[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return
    }
    const kind = String(r.kind ?? r.k ?? '').trim()
    if (!PSYCH_KINDS.includes(kind)) {
      c.problems.push(
        `${at}.kind：「${kind || '（空）'}」不是合法值，只能是 ${PSYCH_KINDS.join(' / ')}` +
          '（旧口径的「台阶」已经作废，不要写成级数）',
      )
      return
    }
    // `at` 是这一处心理的位置：直接/间接给状态展示或锚定物，幻觉给幻觉本身，错觉给自欺，侧写给那个散落的点。
    const para = pos(r.at ?? r.quote, `${at}.at`, bodyRows, c)
    if (para == null) {
      c.problems.push(`${at}.at：缺少位置（引用这一处心理的原文）`)
      return
    }

    const quote = String(r.at ?? r.quote ?? '')
    const row = { kind, para, quote }

    // 直接和间接共用的链：背景、结果。显式给 null 也不算错——「没有背景」本身就是事实。
    for (const k of ['bg', 'res']) {
      if (r[k] != null) {
        const p = pos(r[k], `${at}.${k}`, bodyRows, c)
        if (p != null) row[k] = p
      } else {
        row[k] = null
      }
      if (row[k] != null) row[`${k}Quote`] = String(r[k] ?? '')
    }

    // 心理曲线：有方向有强度才算一个点。两个必须成对，否则连不成线。
    const hasDir = r.dir != null || r.d != null
    const hasLv = r.lv != null || r.level != null
    if (hasDir !== hasLv) {
      c.problems.push(
        `${at}：心理曲线要的是方向 + 强度（dir 取值 -1/0/1，lv 取值 1~3），两个一起给或者都不给`,
      )
    } else if (hasDir) {
      const dir = asNum(r.dir ?? r.d)
      const lv = asNum(r.lv ?? r.level)
      if (![-1, 0, 1].includes(dir)) c.problems.push(`${at}.dir：只能是 -1 / 0 / 1`)
      else if (!(lv >= 1 && lv <= 3)) c.problems.push(`${at}.lv：只能是 1 ~ 3`)
      else {
        row.dir = dir
        row.lv = lv
      }
    }

    if (kind === '直接') {
      if (r.ins != null) {
        const ins = String(r.ins).trim()
        if (!INSERT_POINTS.includes(ins)) {
          c.problems.push(`${at}.ins：「${ins}」不是合法的插入点，只能是 ${INSERT_POINTS.join(' / ')}`)
        } else row.ins = ins
      }
      if (r.n != null) {
        const n = asNum(r.n)
        if (!(n >= 1 && n <= 9)) c.problems.push(`${at}.n：同义展示次数应该是 1~9 的整数`)
        else row.n = Math.round(n)
      }
    }

    if (kind === '间接') {
      if (r.word != null) row.word = String(r.word).trim()
      if (r.anchor != null) {
        const a = String(r.anchor).trim()
        if (!ANCHOR_TYPES.includes(a)) {
          c.problems.push(`${at}.anchor：「${a}」不是合法的锚定物类型，只能是 ${ANCHOR_TYPES.join(' / ')}`)
        } else row.anchor = a
      }
    }

    if (kind === '幻觉') {
      if (r.sub != null) {
        const s = String(r.sub).trim()
        if (!HALLUC_FORMS.includes(s)) {
          c.problems.push(`${at}.sub：「${s}」不是幻觉的类型，只能是 ${HALLUC_FORMS.join(' / ')}`)
        } else row.sub = s
      }
      for (const k of ['enter', 'exit', 'fore']) {
        if (r[k] != null) {
          const p = pos(r[k], `${at}.${k}`, bodyRows, c)
          if (p != null) {
            row[k] = p
            row[`${k}Quote`] = String(r[k] ?? '')
          }
        }
      }
    }

    if (kind === '错觉') {
      // 不在这里拒收：标了入幻/破幻点是一个**读数**（标错了类型），由 psych.js 报出来，
      // 比在解析阶段拦掉更有用——作者要看到的是「你把两种混沌混了」，不是一句格式错。
      for (const k of ['enter', 'exit', 'breach']) {
        if (r[k] != null) {
          const p = pos(r[k], `${at}.${k}`, bodyRows, c)
          if (p != null) row[k] = p
        }
      }
      if (r.back != null) row.back = r.back !== false
    }

    out.push(row)
  })
  return out
}

// ── devices：节点三手段 ───────────────────────────────────────
//
// 作者的 4.4.3：高潮/低谷这类节点上，看作者用了哪几样——内心活动、视角变化、细微波动。
// 一条记录 = 一个节点；三样都可以不写（那就是「这一处一样手段都没有」，本身是读数）。

function readDevices(arr, bodyRows, c) {
  if (!Array.isArray(arr)) {
    c.problems.push('devices：应该是数组，每个节点一条')
    return []
  }
  const out = []
  arr.forEach((r, i) => {
    const at = `devices[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return
    }
    const para = pos(r.at ?? r.quote ?? r.node, `${at}.at`, bodyRows, c)
    if (para == null) {
      c.problems.push(`${at}.at：缺少节点位置（引用节点处的那句原文）`)
      return
    }
    const row = { para }
    for (const k of DEVICE_KEYS) {
      if (r[k] == null || r[k] === false) continue
      // `true` 只表示「这里有」，没给原文；给原文的按引用定位。
      if (r[k] === true) {
        row[k] = { para, quote: null }
        continue
      }
      const p = pos(r[k], `${at}.${k}`, bodyRows, c)
      if (p != null) row[k] = { para: p, quote: String(r[k] ?? '') }
    }
    out.push(row)
  })
  return out
}

// ── cards：炼卡的原料（底账）─────────────────────────────────
//
// 作者 2026-12-01 的口径：**卡不是线的一部分，是和线同等层次的另一种形态**——
// 「角色卡 / 背景卡 / 设定卡」，类似于底层规则。线管「怎么变」，卡管「本来是什么」。
//
// 2026-12-01 再补两条，都是结构性的：
//   · **卡不是静态的**：卡要随时填补。所以一张卡 = 时间线：`at` 是第一次交代，
//     `fills` 是之后一次次的补充（每次都要给原文定位）。只有一次交代的卡叫「交完就没了」。
//   · **类型要放宽**：角色 / 背景 / 设定之外还有事件 / 伏笔 / 关系 / 道具 / 意象——
//     这些同样是「本来是什么」的底账，不是曲线。

function readCards(arr, bodyRows, c) {
  if (!Array.isArray(arr)) {
    c.problems.push('cards：应该是数组，每张底账一条')
    return []
  }
  const out = []
  arr.forEach((r, i) => {
    const at = `cards[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return
    }
    const kind = String(r.kind ?? r.k ?? '').trim()
    // 作者 2026-12-04：线和卡都是**开放集合**，要不断添加补充。
    // 未知类型照收、照进报告，标 known:false——不拒收，也不猜它怎么判。
    const kindKnown = CARD_KINDS.includes(kind)
    if (!kind) {
      c.problems.push(`${at}.kind：缺少卡类型（已认识的有 ${CARD_KINDS.join(' / ')}，也可以自己起一个新类型）`)
      return
    }
    const name = String(r.name ?? r.n ?? '').trim()
    if (!name) c.problems.push(`${at}.name：缺少卡的名字（角色名 / 地名 / 设定名 / 事件名）`)
    // 卡不是一张张卡，而是**一套带时间戳的卡组**（作者 2026-12-01）：
    // 同一个东西在时间线的不同点上是什么状态——比如「角色A 段3 懦弱 → 段20 坚强」。
    // 三种写法都收：states（首选）、at+fills（老写法，等价于「状态 + 之后的状态」）、at 单个状态。
    const statesRaw = Array.isArray(r.states)
      ? r.states
      : [
        ...(r.at != null || r.quote != null ? [{ at: r.at ?? r.quote, state: r.state ?? r.note ?? '' }] : []),
        ...(Array.isArray(r.fills) ? r.fills : []),
      ]
    const states = statesRaw.map((f, k) => {
      const quote = typeof f === 'string' ? f : f?.at ?? f?.quote
      // 账本回传（anchors.cards）只带段号：直接按段号定位，不让它再去找原文。
      const where = (f && typeof f === 'object' && Number.isFinite(Number(f.para)) && f.para != null)
        ? Number(f.para)
        : pos(quote, `${at}.states[${k}]`, bodyRows, c)
      if (where == null) return null
      return {
        para: where,
        state: typeof f === 'object' ? String(f.state ?? f.note ?? '') : '',
        quote: String(quote ?? ''),
      }
    }).filter(Boolean).sort((a, b) => a.para - b.para)
    if (!states.length) {
      c.problems.push(`${at}：缺少时间点（卡组至少要有一个时间戳：引用交代它的那句原文）`)
    }

    // 状态变化点和「卡与卡对不上」的位置，都由标注者指出，工具只负责报。
    const breaks = Array.isArray(r.breaks) ? r.breaks : (r.breaks ? [r.breaks] : [])
    const breakRows = breaks.map((b, k) => {
      const where = pos(typeof b === 'string' ? b : b?.at ?? b?.quote, `${at}.breaks[${k}]`, bodyRows, c)
      return where == null ? null : { para: where, why: typeof b === 'object' ? String(b.why ?? '') : '' }
    }).filter(Boolean)

    out.push({
      kind,
      known: kindKnown,
      name,
      // 卡组：带时间戳的状态序列（第一个就是「第一次交代」）。
      states,
      para: states[0]?.para ?? null,
      note: r.note != null ? String(r.note) : '',
      breaks: breakRows,
      // 卡与卡之间的连边：同类之间、跨类之间都要连（作者 2026-12-01）。
      links: (Array.isArray(r.links) ? r.links : []).map((k) => ({
        to: String(k?.to ?? k?.name ?? '').trim(),
        kind: CARD_LINK_KINDS.includes(k?.kind) ? k.kind : '关联',
        note: String(k?.note ?? ''),
      })).filter((k) => k.to),
    })
  })
  return out
}

// ── lines：线的整体抽象（从大到细的第一步）──────────────────
//
// 作者 2026-12-01：**线不是堆出来的，是从文章整体中抽离出来的**；具体的事件、逻辑链、
// 对话这些细的部分「只是用来校准波动方向的点」。
//
// 所以线要先给「整条怎么走」：一句话（whole）+ 几个转向点（turns，引原文 + 方向）。
// 工具随后拿细部点去校准，合不合都会报，但**不会拿细部点去拼线**。

function readLines(arr, bodyRows, c) {
  if (!Array.isArray(arr)) {
    c.problems.push('lines：应该是数组，每条线一条（剧情 / 氛围 / 心理 / 角色 / 暗线 / 逻辑 / 时间）')
    return []
  }
  const out = []
  const seen = new Set()
  arr.forEach((r, i) => {
    const at = `lines[${i}]`
    if (!r || typeof r !== 'object') {
      c.problems.push(`${at}：应该是对象`)
      return
    }
    const name = String(r.name ?? r.line ?? '').trim()
    // 线也是开放集合：认得的线有专门判据，不认得的照常登记、照常进报告。
    const nameKnown = LINE_NAMES.includes(name)
    if (!name) {
      c.problems.push(`${at}.name：缺少线的名字（已认识的有 ${LINE_NAMES.join(' / ')}，也可以自己起一条）`)
      return
    }
    if (seen.has(name)) c.problems.push(`${at}.name：${name}线写了两次——一条线只给一条整体抽象`)
    seen.add(name)
    const whole = String(r.whole ?? r.summary ?? '').trim()
    if (!whole) {
      c.problems.push(`${at}.whole：缺少「整条线怎么走」的一句（这是从整体抽离的那一步，工具不替你猜）`)
    }
    const turns = (Array.isArray(r.turns) ? r.turns : []).map((t, k) => {
      const para = pos(t?.at ?? t?.quote, `${at}.turns[${k}]`, bodyRows, c)
      const dir = asNum(t?.dir ?? t?.direction)
      if (para == null) return null
      if (![-1, 0, 1].includes(dir)) {
        c.problems.push(`${at}.turns[${k}].dir：转向点要给方向 -1 / 0 / 1`)
        return null
      }
      return { para, dir, note: String(t?.note ?? '') }
    }).filter(Boolean).sort((a, b) => a.para - b.para)

    out.push({ name, known: nameKnown, whole, note: String(r.note ?? ''), turns })
  })
  return out
}

// ── entry point ───────────────────────────────────────────────

/**
 * @param {string} text              annotation as JSON text
 * @param {{para:number,text:string}[]} bodyRows  the article, for locating quotes
 * @param {string} [endingText]      older separate ending argument
 */
export function parseAnnotation(text, bodyRows, endingText) {
  const c = checker()
  const rows = bodyRows ?? []
  const out = {
    p1Rows: [], foreshadowingRows: [], carrierRows: [], logicRows: [],
    themeDecl: null, endingRow: null, groups: [], chapters: [], psychRows: [], deviceRows: [], cardRows: [], lineRows: [],
    supplied: [], parasGranularity: null, units: [], unitNotes: [], lyricRows: [], problems: c.problems,
  }

  let raw = null
  if (text) {
    try {
      raw = JSON.parse(text)
    } catch (e) {
      c.problems.push(`annotation 不是合法 JSON：${e.message}`)
      return out
    }
  }

  if (raw != null) {
    const obj = Array.isArray(raw) ? { paras: raw } : raw
    if (!obj || typeof obj !== 'object') {
      c.problems.push('annotation：应该是对象或数组')
      return out
    }
    if (obj.groups != null) {
      out.groups = readGroups(obj.groups, rows.length, c)
    }
    if (obj.chapters != null) {
      out.chapters = readChapters(obj.chapters, rows.length, c)
      if (out.chapters.length) out.supplied.push('章')
    }
    // 作者 2026-12-08：章级 token 只在**第一次初读**时用（章首尾是人为切开的，会断），
    // 只用一次、用完即弃。这里把它转成群级通路，粒度标成「章级（初读）」。
    if (out.chapters.length && !out.groups.length) {
      out.groups = out.chapters.map((ch) => [ch.from, ch.to])
      const toks = out.chapters.map((ch) => ch.token).filter(Boolean)
      if (toks.length === out.chapters.length) {
        out.p1Rows = expandGroupTokens(toks, out.groups, c)
        out.parasGranularity = '章级（初读）'
        out.supplied.push('段落')
        out.supplied.push('段落群')
      }
      // 作者 2026-12-08：章开头找起始点、章末尾找结束点，相邻「始—末」合成单元故事
      const merged = mergeUnits(out.chapters)
      out.units = merged.units
      out.unitNotes = merged.notes
      if (out.units.length) out.supplied.push('单元故事边界')
    }
    if (obj.paras != null) {
      // 群级 or 段级：token 数等于群数、且不等于段数 → 按群展开（作者 2026-12-06）
      const text = typeof obj.paras === 'string'
        ? obj.paras
        : (Array.isArray(obj.paras) ? obj.paras.join(' ') : '')
      const tokens = text.trim().split(/[\s,，]+/).filter(Boolean)
      if (out.groups.length && tokens.length === out.groups.length && tokens.length !== rows.length) {
        out.p1Rows = expandGroupTokens(tokens, out.groups, c)
        out.parasGranularity = '群级'
      } else {
        out.p1Rows = readParas(obj.paras, c, rows.length)
        out.parasGranularity = '段级'
      }
      if (out.p1Rows.length) out.supplied.push('段落')
    }
    if (obj.hooks != null || obj.foreshadowing != null) {
      out.foreshadowingRows = readHooks(obj.hooks ?? obj.foreshadowing, rows, c)
      if (out.foreshadowingRows.length) out.supplied.push('伏笔')
    }
    if (obj.carriers != null) {
      out.carrierRows = readCarriers(obj.carriers, rows, c)
      if (out.carrierRows.length) out.supplied.push('承载物')
    }
    if (obj.chains != null || obj.logic != null) {
      out.logicRows = readChains(obj.chains ?? obj.logic, rows, c)
      if (out.logicRows.length) out.supplied.push('逻辑')
    }
    if (obj.theme != null) {
      out.themeDecl = readTheme(obj.theme, rows, c)
      if (out.themeDecl?.intersections?.length) out.supplied.push('暗线')
    }
    if (out.groups.length) out.supplied.push('段落群')
    if (obj.ending != null) {
      out.endingRow = readEnding(obj.ending, rows, c)
      if (out.endingRow) out.supplied.push('结尾')
    }
    if (obj.psych != null) {
      out.psychRows = readPsych(obj.psych, rows, c)
      if (out.psychRows.length) out.supplied.push('心理')
    }
    if (obj.devices != null) {
      out.deviceRows = readDevices(obj.devices, rows, c)
      if (out.deviceRows.length) out.supplied.push('节点手法')
    }
    if (obj.cards != null || obj.ledger != null) {
      // 账本 + 本次卡组按名字合并（追加状态，不覆盖旧状态）
      out.cardRows = readCards(mergeLedger(obj.ledger, obj.cards), rows, c)
      if (out.cardRows.length) out.supplied.push('底账卡')
    }
    if (obj.lyric != null) {
      out.lyricRows = readLyrics(obj.lyric, rows, c)
      if (out.lyricRows.length) out.supplied.push('抒情')
    }
    if (obj.lines != null) {
      out.lineRows = readLines(obj.lines, rows, c)
      if (out.lineRows.length) out.supplied.push('线')
    }
  }

  if (!out.endingRow && endingText) {
    try {
      out.endingRow = readEnding(JSON.parse(endingText), rows, c)
      if (out.endingRow) out.supplied.push('结尾')
    } catch (e) {
      c.problems.push(`ending 不是合法 JSON：${e.message}`)
    }
  }

  return out
}

export const ENUMS = {
  FUNCTIONS,
  DTYPES,
  ORDER_VALUES,
  ORIGIN_VALUES,
  FORMS,
  TRENDS,
  REL_DIMS,
  PSYCH_KINDS,
  INSERT_POINTS,
  ANCHOR_TYPES,
  HALLUC_FORMS,
  DEVICE_KEYS,
  CARD_KINDS,
  CARD_LINK_KINDS,
  LINE_NAMES,
  MEASURES: descMeasures(),
}

/**
 * Produce a quote from paragraph `para` that `locate` would resolve to exactly
 * that paragraph.
 *
 * This is the inverse of `locate`, and it exists so the format documentation can
 * show examples taken from the user's actual text. A made-up example is worse
 * than useless here: the agent copies it, the copy fails to locate, and the
 * first thing it learns about the format is an error caused by the manual.
 *
 * Grows the slice from the start of the paragraph until it is unique, falling
 * back to the whole paragraph, then null if even that is ambiguous.
 */
export function uniqueQuote(bodyRows, para, maxLen = 24) {
  const row = (bodyRows ?? []).find((r) => Number(r.para) === Number(para))
  if (!row) return null
  const text = String(row.text ?? '').trim()
  if (!text) return null
  const count = (q) => bodyRows.filter((r) => String(r.text ?? '').includes(q)).length
  // Start at 8 rather than 6: a six-character slice is usually unique but reads
  // as a fragment, and the example is meant to look like something a person
  // would actually quote.
  for (let len = Math.min(8, text.length); len <= Math.min(text.length, maxLen); len += 1) {
    const q = text.slice(0, len)
    if (count(q) === 1) return q
  }
  // Shorter than 8 characters but still unique (a very short paragraph).
  for (let len = 6; len < Math.min(8, text.length); len += 1) {
    const q = text.slice(0, len)
    if (count(q) === 1) return q
  }
  return count(text) === 1 ? text : null
}
