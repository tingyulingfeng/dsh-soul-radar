/**
 * 心理（显化）· 五类判法 —— 只出读数，不进分。
 *
 * 依据：作者 2026-12-01 写完的「五、描述 →（一）描写 → 4.心理（显化）」。
 * 五类形态：直接 / 间接 / 幻觉 / 错觉 / 侧写。
 *
 * 为什么这一层不接进加分侧：作者 2026-11-15 定的「描述 = 判法，评分依据 = 阅读体验」。
 * 心理属于描写，所以它只回答「这一处是怎么写的、坑在不在」；写得好不好、值多少分，
 * 归还没写的「详略」。这条在 rules.json 的 psych.score = false 里也写死了。
 *
 * 为什么判读数要挂在**段落群 / 剧情段**上（而不是只报段号）：作者的硬规矩是
 * 「判定用曲线，不用段数」——段号只用来指路。同一句心理放在不同的剧情段里，
 * 「该不该有」的答案不一样，所以读数必须带着它在哪一段、哪条剧情段的坐标。
 *
 * 判不了的（杂波、幻觉有没有当场改剧情、角色想法和作为符不符合角色线）
 * 一律报「你自己判」的依据，不猜——作者 2026-11-15 的原则。
 */

/** 五类形态的顺序，就是作者正文里的顺序。 */
export const PSYCH_KINDS = ['直接', '间接', '幻觉', '错觉', '侧写']

/** 显示名。 */
export const KIND_TITLE = {
  直接: '直接心理描写',
  间接: '间接心理描写',
  幻觉: '混沌·幻觉',
  错觉: '混沌·错觉',
  侧写: '心理侧写',
}

/** 启动词：能把普通描写化成意象的。 */
export const STARTERS = ['仿佛', '宛如', '犹如', '如同', '似乎', '好像', '只觉', '恍若', '好似', '就像', '就好像', '感觉']
/**
 * 已经泛滥的启动词（作者原话：「就像」「就好像」「感觉」过于直白且被过度使用，
 * 很难起到效果，甚至可能引起读者反感）。注意「就好像」同时出现在他的两组例子里——
 * 自己也会撞车，所以这里只降级为提示，不判错。
 */
export const OVERUSED = ['就像', '就好像', '感觉', '感觉到']

/** 直接心理描写的插入点。默认是「结果之后」（点破）。 */
export const INSERT_POINTS = ['结果之后', '结果之前', '背景之前']
export const INSERT_NOTE = {
  结果之后: '点破（默认）',
  结果之前: '强调：增加心理变化的突然性',
  背景之前: '强调：把状态摆到最前面',
}

/** 幻觉的两类。 */
export const HALLUC_FORMS = ['无中生有', '否认现实']

/** 锚定物的两类。 */
export const ANCHOR_TYPES = ['常识型', '共识型']

const num = (x, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d)
const last = (xs) => xs[xs.length - 1]

/** 读数条目：带层、判据 id、位置锚点、值、档位、依据。 */
function reading({ id, name, kind, para, anchor, value, level, note, basis, span }) {
  return {
    step: 'devices',
    id,
    kind,
    name,
    // 位置锚点三种写法：段号区间（这一条读了哪几段）/ 段落群 id / 剧情段 id。
    // 区间要的是**这一条读数实际覆盖的段**，不是整个段落群——段落群和剧情段只作坐标。
    anchor: span ? { ...anchor, range: [Math.min(...span), Math.max(...span)] } : anchor,
    value,
    level,
    note,
    basis,
  }
}

/** 这一处落在哪个段落群 / 剧情段 / 故事 / 节点旁边——读数必须带这个坐标。 */
function locate(para, positions) {
  const group = (positions?.groups ?? []).find((g) => para >= g.from && para <= g.to) ?? null
  const arc = (positions?.arcs ?? []).find((a) => para >= a.from && para <= a.to) ?? null
  const story = (positions?.stories ?? []).find((s) => para >= s.from && para <= s.to) ?? null
  // 手法挂在节点上（作者 2026-12-01 确认）：离节点太远的，读数是「不在这处节点上」。
  // 「±2 段」**是工具自定的阈值**，不是作者口径，可调（作者只说「要挂在节点上」，没给数）。
  const node = (positions?.nodes ?? []).find((n) => n.para === para)
    ?? (positions?.nodes ?? []).find((n) => Math.abs(n.para - para) <= 2)
    ?? null
  return {
    para,
    group: group?.id ?? null,
    arc: arc?.id ?? null,
    story: story?.id ?? null,
    node: node?.id ?? null,
    offNode: !node,
    range: [para, para],
  }
}

const spanOf = (...ps) => {
  const ns = ps.filter((p) => Number.isFinite(Number(p))).map(Number).filter((n) => n > 0)
  return ns.length ? [Math.min(...ns), Math.max(...ns)] : null
}

/**
 * 一个直接心理描写：三段链齐不齐、插入点在哪、同义展示几次。
 * 作者 4.1 的三个坑，正好三条读数。
 */
function judgeDirect(rows, positions) {
  const out = []
  for (const r of rows) {
    const at = locate(r.para, positions)
    const hasBg = r.bg != null
    const hasRes = r.res != null
    const chain = hasBg && hasRes ? '三段齐' : hasBg ? '缺结果' : hasRes ? '缺背景' : '只有状态展示'
    out.push(reading({
      id: 'psy_direct_chain',
      name: '直接·三段链',
      kind: '直接',
      para: r.para,
      anchor: at,
      value: { bg: r.bg ?? null, state: r.para, res: r.res ?? null, n: r.n ?? 1 },
      span: spanOf(r.bg, r.para, r.res),
      level: chain,
      note: chain === '三段齐'
        ? '背景→状态→结果都在，这是一条完整的直接心理描写链。'
        : chain === '只有状态展示'
          ? '只有一句状态展示（「我被吓了一跳」这一类），**这不算直接心理描写**——它缺背景也缺结果，读者没有可认同的过程。'
          : `链上少了一段（${chain}）。作者 4.1：直接心理描写是背景+状态展示+结果三段构成的逻辑链，可能是一句话、一段或一个段落群。`,
      basis: '补充依据 4.1（psy_direct_chain）',
    }))
    if (r.ins != null) {
      out.push(reading({
        id: 'psy_direct_insert',
        name: '直接·插入点',
        kind: '直接',
        para: r.para,
        anchor: at,
        value: r.ins,
        level: r.ins,
        note: `${INSERT_NOTE[r.ins] ?? r.ins}——` +
          (r.ins === '结果之后'
            ? '默认用法，用来点破。'
            : `插在${r.ins}，用来强调、增加突然性。作者 4.1 的另一个用法（不是错，是另一种效果）。`),
        basis: '补充依据 4.1（psy_direct_insert）',
      }))
    }
  }

  // 同一段落群里同义展示 ≤2 次。这是「数量」那条，按段落群算，不按段算。
  const perGroup = new Map()
  for (const r of rows) {
    const key = locate(r.para, positions).group ?? `p${r.para}`
    perGroup.set(key, (perGroup.get(key) ?? 0) + num(r.n, 1))
  }
  for (const [key, total] of perGroup) {
    if (total <= 2) continue
    const ids = rows.filter((r) => (locate(r.para, positions).group ?? `p${r.para}`) === key)
    out.push(reading({
      id: 'psy_direct_repeat',
      name: '直接·同义重复',
      kind: '直接',
      para: ids[0]?.para ?? null,
      anchor: locate(ids[0]?.para ?? 1, positions),
      value: { group: key, total, places: ids.map((x) => x.para) },
      span: spanOf(...ids.map((x) => x.para)),
      level: '超限',
      note: `「${key}」这个段落群里同义展示一共 ${total} 次（作者的口径：≤2 次；原文用例是五次）。` +
        '读者能明白意图，但接受不了啰嗦，很容易对作者本人产生恶感——那就已经从文里掉出去了。',
      basis: '补充依据 4.1（psy_direct_repeat）',
    }))
  }
  return out
}

/** 一个间接心理描写：启动词成不成、锚定物贴不贴、前后有没有留缓冲。 */
function judgeIndirect(rows, positions) {
  const out = []
  rows.forEach((r, i) => {
    const at = locate(r.para, positions)
    const word = r.word ?? null
    if (word) {
      const overused = OVERUSED.includes(word)
      out.push(reading({
        id: 'psy_indirect_starter',
        name: '间接·启动词',
        kind: '间接',
        para: r.para,
        anchor: at,
        value: word,
        level: overused ? '能启动，但已泛滥' : '成立',
        note: overused
          ? `「${word}」能把普通描写化成意象，但作者自己点了名：这类词过于直白、被过度使用，很难起到效果，甚至会引起反感。`
          : `「${word}」把这一句从普通的环境互动变成了代表心理状态的意象。`,
        basis: '补充依据 4.2（psy_indirect_starter）',
      }))
    } else {
      out.push(reading({
        id: 'psy_indirect_starter',
        name: '间接·启动词',
        kind: '间接',
        para: r.para,
        anchor: at,
        value: null,
        level: '没标启动词',
        note: '没有启动词时，这一句只是普通的角色相关描写，**不算锚定物**。' +
          '作者 4.2：普通描写要成为锚定物，前提是有一个启动词把它化成意象。',
        basis: '补充依据 4.2（psy_indirect_starter）',
      }))
    }

    if (r.anchor != null) {
      out.push(reading({
        id: 'psy_indirect_anchor',
        name: '间接·锚定物',
        kind: '间接',
        para: r.para,
        anchor: at,
        value: r.anchor,
        level: r.anchor === '不明' ? '读者理解不了' : '贴合',
        note: r.anchor === '常识型'
          ? '常识型锚定物：符合常理的那种（春风吹进心田=感动、寒风刮过心间=受打击）。'
          : r.anchor === '共识型'
            ? '共识型锚定物：广泛认同的那种（「把我当猴耍」=愤怒、「v我50」=在逗你）。'
            : '两样都不是——读者没有可以共用的联想，锚定物就抛空了。',
        basis: '补充依据 4.2（psy_indirect_anchor）',
      }))
    }

    if (i === 0) return
    const prev = rows[i - 1]
    const gap = r.para - prev.para
    const sameGroup = locate(r.para, positions).group === locate(prev.para, positions).group
    const borrowedBg = r.bg != null && (r.bg === prev.res || r.bg === prev.para)
    // 作者给的是三条规则，各判各的：① 间隔 ≥1 段；② 同群最多两次；③ 不能拿上一处当背景。
    // （2026-12-03 修正：以前把「同群」直接当成违规，两处隔 3 段、各用各的背景也会被误判。）
    if (gap < 2 || borrowedBg) {
      const why = borrowedBg
        ? '拿上一处当这一处的背景'
        : `两处只隔了 ${Math.max(gap, 0)} 段`
      out.push(reading({
        id: 'psy_indirect_rhythm',
        name: '间接·节奏',
        kind: '间接',
        para: r.para,
        anchor: at,
        value: { gap, sameGroup, borrowedBg, prev: prev.para },
        span: spanOf(prev.para, r.para),
        level: '没留缓冲',
        note: `这一处和上一处间接心理（段 ${prev.para}）${why}——` +
          '间接心理要读者自己脑补，上一处还没消化完就接下一处，情绪会脱节。' +
          '作者给的办法：把中间那处去掉，或者改成直接心理描写。',
        basis: '补充依据 4.2（psy_indirect_rhythm）',
      }))
    }
    // 同一个段落群里，间接心理超过两次才报——这是「数量上限」，不是「同群就违规」。
    if (sameGroup) {
      const gid = locate(r.para, positions).group
      const inGroup = rows.slice(0, i + 1).filter((x) => locate(x.para, positions).group === gid)
      if (inGroup.length > 2) {
        out.push(reading({
          id: 'psy_indirect_group',
          name: '间接·同群次数',
          kind: '间接',
          para: r.para,
          anchor: at,
          value: { group: gid, count: inGroup.length, places: inGroup.map((x) => x.para) },
          span: spanOf(...inGroup.map((x) => x.para)),
          level: '同群超过两次',
          note: `「${gid}」这个段落群里有 ${inGroup.length} 处间接心理（作者的口径：同群最多两次）——` +
            '间接心理要读者自己脑补，同一群里挤第三处，读者还没消化完就被推着走。',
          basis: '补充依据 4.2（psy_indirect_group）',
        }))
      }
    }
  })
  return out
}

/** 幻觉：形态、入幻破幻点、暗线伏笔。 */
function judgeHalluc(rows, positions) {
  const out = []
  const anyFore = rows.some((r) => r.fore != null)
  for (const r of rows) {
    const at = locate(r.para, positions)
    out.push(reading({
      id: 'psy_halluc_form',
      name: '幻觉·形态',
      kind: '幻觉',
      para: r.para,
      anchor: at,
      value: r.sub ?? null,
      level: r.sub ?? '没标形态',
      note: r.sub === '无中生有'
        ? '无中生有：把脑子里想的东西当成正在发生的（作者的用例：脑补相遇、相识、相恋）。'
        : r.sub === '否认现实'
          ? '否认现实：把已经发生的东西否掉（作者的用例：父亲的话把心动掐灭）。'
          : '幻觉分无中生有、否认现实两类——标了才判得准。',
      basis: '补充依据 4.3.1（psy_halluc_form）',
    }))

    const frame = r.enter != null && r.exit != null
      ? '两端都在'
      : r.enter != null ? '缺破幻点' : r.exit != null ? '缺入幻点' : '两端都没有'
    out.push(reading({
      id: 'psy_halluc_frame',
      name: '幻觉·入幻破幻',
      kind: '幻觉',
      para: r.para,
      anchor: at,
      value: { enter: r.enter ?? null, exit: r.exit ?? null },
      span: spanOf(r.enter, r.para, r.exit),
      level: frame,
      note: frame === '两端都在'
        ? '入幻点和破幻点都在，幻觉和剧情线分得开。'
        : `${frame}——作者 4.3.1 的警告：不添入幻点和破幻点，幻觉和剧情线就会混在一起，` +
          '角色的心理轨迹会逐渐脱离大纲（原文用例里，女孩的人设瞬间崩塌，氛围跑偏）。',
      basis: '补充依据 4.3.1（psy_halluc_frame）',
    }))
  }

  // 多次幻觉连起来是暗线，必须埋伏笔。
  if (rows.length >= 2 && !anyFore) {
    out.push(reading({
      id: 'psy_halluc_foreshadow',
      name: '幻觉·暗线伏笔',
      kind: '幻觉',
      para: rows[0].para,
      anchor: locate(rows[0].para, positions),
      value: { count: rows.length, fore: null },
      level: '没有伏笔',
      note: `这一篇有 ${rows.length} 处幻觉，连起来就是一条暗线——但一处伏笔都没埋。` +
        '作者 4.3.1：不提前埋好，幻觉就成了孤立于整体剧情之外的东西，后面想接也用不上，读者还会莫名其妙。',
      basis: '补充依据 4.3.1（psy_halluc_foreshadow）；「2 处以上」是工具自定的阈值，不是作者口径，可调',
    }))
  } else if (anyFore) {
    const withFore = rows.filter((r) => r.fore != null)
    out.push(reading({
      id: 'psy_halluc_foreshadow',
      name: '幻觉·暗线伏笔',
      kind: '幻觉',
      para: withFore[0].para,
      anchor: locate(withFore[0].para, positions),
      value: { count: rows.length, fore: withFore.length },
      level: '有伏笔',
      note: `${rows.length} 处幻觉里埋了 ${withFore.length} 处伏笔，暗线接得上整体剧情。`,
      basis: '补充依据 4.3.1（psy_halluc_foreshadow）；「2 处以上」是工具自定的阈值，不是作者口径，可调',
    }))
  }
  return out
}

/** 错觉：没有入幻破幻点、要被现实击穿、要从结果倒推。 */
function judgeIllusion(rows, positions) {
  const out = []
  for (const r of rows) {
    const at = locate(r.para, positions)

    // 标了入幻/破幻点＝标错类型。这不是小事：混淆两种混沌，判法会整个反过来。
    if (r.enter != null || r.exit != null) {
      out.push(reading({
        id: 'psy_illus_points',
        name: '错觉·边界',
        kind: '错觉',
        para: r.para,
        anchor: at,
        value: { enter: r.enter ?? null, exit: r.exit ?? null },
        level: '标错了类型',
        note: '**错觉既没有入幻点也没有破幻点**——它没脱离剧情线。有入幻/破幻点的应该是幻觉：' +
          '两类的分界就在这里，标错则判法整个反过来。',
        basis: '补充依据 4.3.2（psy_illus_points）',
      }))
    }

    out.push(reading({
      id: 'psy_illus_breach',
      name: '错觉·击穿',
      kind: '错觉',
      para: r.para,
      anchor: at,
      value: r.breach ?? null,
      level: r.breach != null ? '会被击穿' : '没写击穿点',
      note: r.breach != null
        ? '写了被现实击穿的点——错觉这才算结束，并且转折有了来源。'
        : '没有击穿点：错觉会一直影响角色和剧情，读者等不到那个「终于醒了」的转折。' +
          '作者 4.3.2：错觉的典型用法就是赌徒——一路自欺，直到被实际结果打穿。',
      basis: '补充依据 4.3.2（psy_illus_breach）',
    }))

    if (r.back === false) {
      out.push(reading({
        id: 'psy_illus_backcast',
        name: '错觉·倒推',
        kind: '错觉',
        para: r.para,
        anchor: at,
        value: false,
        level: '顺着写下去',
        note: '没有从结果倒推，而是顺理成章地往下写——这样写不出「心理被扭曲」的效果，' +
          '读者只会觉得角色在自我安慰。作者 4.3.2 的原话：要反过来先定它会被怎么击穿。',
        basis: '补充依据 4.3.2（psy_illus_backcast）',
      }))
    }
  }
  return out
}

/** 侧写：不能单独用、必须拆散进剧情线、必须依托一条曲线。 */
function judgeProfile(rows, positions, psychCurve = []) {
  const out = []
  const at = rows.length ? locate(rows[0].para, positions) : null
  if (!rows.length) return out

  // 作者 4.4.1 的坑是「一股脑塞一处」，要求拆散；但「至少两处、跨度 ≥ 全文两成」这两个数
  // **是工具自定的阈值，不是作者口径**，可调（作者只说了「要拆散」，没给数）。
  const span = Math.max(
    ...(positions?.groups ?? []).map((g) => g.to),
    ...(positions?.arcs ?? []).map((a) => a.to),
    1,
  )
  const spread = rows.length >= 2 && (last(rows).para - rows[0].para) >= Math.max(3, Math.round(span * 0.2))
  out.push(reading({
    id: 'psy_profile_split',
    name: '侧写·拆散',
    kind: '侧写',
    para: rows[0].para,
    anchor: at,
    value: { n: rows.length, from: rows[0].para, to: last(rows).para },
    span: spanOf(rows[0].para, last(rows).para),
    level: rows.length < 2 ? '单独使用' : spread ? '拆散进剧情线' : '堆在一处',
    note: rows.length < 2
      ? '只标了一处——心理侧写不能单独使用，它是一条曲线，不是一句话。'
      : spread
        ? `${rows.length} 处散在全篇（段 ${Math.min(...rows.map((r) => r.para))} 到 ${Math.max(...rows.map((r) => r.para))}），和碎片式描写是同一判定方式：物理层、心理层各论各的。`
        : `${rows.length} 处却挤在段 ${Math.min(...rows.map((r) => r.para))}–${Math.max(...rows.map((r) => r.para))} 这一小段里——` +
          '作者 4.4.1 的坑：设定一股脑全塞一处，读者直接跳过。',
    basis: '补充依据 4.4（psy_profile_split）',
  }))

  out.push(reading({
    id: 'psy_profile_curve',
    name: '侧写·曲线',
    kind: '侧写',
    para: rows[0].para,
    anchor: at,
    value: { points: psychCurve.length },
    level: psychCurve.length >= 2 ? '有曲线' : '没有曲线',
    note: psychCurve.length >= 2
      ? `心理曲线有 ${psychCurve.length} 个点，侧写是这条线上的骨架，直接/间接/混沌再在节点上显化。`
      : '心理曲线读不出来（标注里没有带方向 d 和强度 lv 的心理点）——侧写缺了骨架，' +
        '五类里的另外四类就只是散点，这一层只能报「写了什么」，报不了「顺着什么走」。',
    basis: '补充依据 4.4（psy_profile_curve）',
  }))
  return out
}

/**
 * 判五类心理。
 *
 * @param {object[]} psychRows 解析后的心理标注（见 annotation.js 的 readPsych）
 * @param {object} positions   { groups, arcs, nodes } —— 读数要挂的坐标
 * @param {object[]} psychCurve 心理曲线点（带 dir/lv）
 * @param {object} gates       pipeline 的层状态
 */
export function judgePsych(psychRows = [], positions = {}, psychCurve = [], gates = {}) {
  const rows = (psychRows ?? []).filter((r) => r && r.kind)
  const readings = []
  const warnings = []

  // 位置没定，五类也判不准：同一句心理放在不同的剧情段里，「该不该有/够不够」答案不一样。
  if (gates.nodes !== '定') {
    return {
      measured: false,
      why: '上层未定：第 4 步（锚定节点）还没锚定，心理只登记、不判',
      readings: [],
      warnings: [],
      counts: {},
      kindsUsed: [],
      unreadable: UNREADABLE,
    }
  }

  if (!rows.length) {
    return {
      measured: false,
      why: '标注里没有 psych 这一栏（或用了但没给）',
      readings: [],
      warnings: [],
      counts: {},
      kindsUsed: [],
      unreadable: UNREADABLE,
    }
  }

  const by = (k) => rows.filter((r) => r.kind === k)
  readings.push(...judgeDirect(by('直接'), positions))
  readings.push(...judgeIndirect(by('间接'), positions))
  readings.push(...judgeHalluc(by('幻觉'), positions))
  readings.push(...judgeIllusion(by('错觉'), positions))
  readings.push(...judgeProfile(by('侧写'), positions, psychCurve))

  // 手法挂在节点上（作者 2026-12-01 确认）：离所有节点都远的心理描写，
  // 按作者 4.4.3 的口径「只有在角色心理变化的节点处才有使用的必要」——报出来，不扣分。
  const off = rows.filter((r) => locate(r.para, positions).offNode)
  if (off.length) {
    readings.push({
      step: 'devices',
      id: 'psy_offnode',
      kind: '手法',
      name: '手法·不在节点上',
      anchor: { ...locate(off[0].para, positions), range: spanOf(...off.map((r) => r.para)) },
      value: { paras: off.map((r) => r.para), kinds: off.map((r) => r.kind) },
      level: '不在节点上',
      note: `${off.length} 处心理手法不在任何节点附近（段 ${off.map((r) => r.para).join('、')}）——` +
        '作者 4.4.3：直接、间接、混沌都要在角色心理变化的节点处才有使用的必要。' +
        '不是错，但读者在那里没有情绪落差要跟，手法的力气会白花。',
      basis: '补充依据 4.4.3 + 作者 2026-12-01（手法挂在节点上）；「±2 段」是工具自定的阈值，不是作者口径，可调',
    })
  }

  for (const r of readings) {
    if (['超限', '没留缓冲', '缺入幻点', '缺破幻点', '两端都没有', '没有伏笔', '没写击穿点', '单独使用', '堆在一处', '读者理解不了', '标错了类型', '顺着写下去', '只有状态展示', '缺结果', '缺背景', '不在节点上', '同群超过两次'].includes(r.level)) {
      warnings.push(`段 ${r.anchor?.para ?? '?'}「${r.name}」：${r.level}——${String(r.note).split('。')[0]}。`)
    }
  }

  const counts = {}
  for (const k of PSYCH_KINDS) counts[k] = by(k).length

  return {
    measured: true,
    why: null,
    readings,
    warnings,
    counts,
    kindsUsed: PSYCH_KINDS.filter((k) => counts[k] > 0),
    unreadable: UNREADABLE,
  }
}

/** 作者写了、但工具读不了的部分——按作者的原则，必须把判断依据交出去。 */
export const UNREADABLE = [
  {
    id: 'psy_halluc_impact',
    name: '幻觉有没有当场改剧情',
    hint: '看幻觉之后那一两段：剧情有没有真的被改变。作者的口径是幻觉**不该**当场改剧情——' +
      '它只影响角色后续心理，累积到一定程度才爆发式地影响剧情线。当场就改了，说明入幻/破幻点没兜住。',
  },
  {
    id: 'psy_noise',
    name: '杂波（是否盖过了核心）',
    hint: '先说出这一篇的核心是什么（作者用例：队长的洞察力与指挥），再看这一段写的东西是不是在服务它。' +
      '作者 4.4.2 的判断很狠：「杂波写得越好越让人印象深刻，就越是容易把原本的核心给埋没。」',
  },
  {
    id: 'psy_role_line',
    name: '角色的想法和作为符不符合角色线',
    hint: '拿这一处的想法/行为和角色线整体对撞：这是这个角色**能想到、做得到**的事吗？' +
      '不符合就是预警——作者 2026-11-30 说的「交叉校验不一致」。',
  },
]
