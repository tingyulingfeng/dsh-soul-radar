/**
 * 阅读体验·标题/简介：只出分档，不进分。
 *
 * 依据：补充依据.txt 六、阅读体验 1（694–750）。
 *   · 标题两作用：吸睛/抢量、筛选/接量；
 *   · 标题对应文章三轴：类型、质量、整体氛围；文章要兑现；
 *   · 没兑现可能是标题的问题，也可能是文章的问题 → 每轴给标题侧/文章侧；
 *   · 1.1 总结式、1.2 抒情式、1.3 缝合式；简介 = 大号标题。
 *
 * 本模块只做规则映射，不写分数、不动 R/C/factor。
 */

const LEVEL_ORDER = { 低: 1, 中: 2, 高: 3 }

const level = (v) => (v === '高' || v === '中' || v === '低' ? v : null)

const text = (v) => (v == null ? '' : String(v).trim())

const answerValue = (answers, key) => {
  const v = answers?.[key]
  return v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v
}

const tagsOf = (signals) =>
  Array.isArray(signals?.tags) ? signals.tags.filter(Boolean).map((x) => String(x)) : []

const promiseOf = (signals) => {
  const p = signals?.promise
  if (!p) return {}
  if (typeof p === 'string') return { type: p }
  return p
}

const side = (lv, direction, confidence = '低', evidence = [], why = '') => ({
  level: level(lv) ?? '未测',
  direction: level(lv) ? direction : null,
  depth: '全文',
  confidence: level(lv) ? confidence : '低',
  evidence,
  why,
})

const row = (id, label, titleSide, articleSide = null) => ({ id, label, titleSide, articleSide })

const ev = (source, field, value) => ({ source, field, value })

function compareLevels(expected, actual) {
  const e = level(expected)
  const a = level(actual)
  if (!e || !a) return null
  if (e === a) return { level: '低', direction: '+', why: `对得上（都是${e}）` }
  if (LEVEL_ORDER[e] > LEVEL_ORDER[a]) {
    return { level: '高', direction: '-', why: `标题预期${e}，正文实际${a}` }
  }
  return { level: '中', direction: '-', why: `标题预期${e}，正文实际${a}（偏低承诺）` }
}

function typeMatch(promiseType, bodyType) {
  const p = text(promiseType)
  const b = text(bodyType)
  if (!p || !b) return null
  return p === b || p.includes(b) || b.includes(p)
}

function focusInfo(bodySignals) {
  const raw = bodySignals?.focus ?? bodySignals?.focusLevel ?? null
  let lv = level(raw?.level ?? raw)
  let why = raw?.why ?? (typeof raw === 'string' ? raw : '')
  if (!lv && typeof raw === 'string') {
    if (/无核心|主次不分|没有重点|东一榔头|什么都写|散/.test(raw)) lv = '低'
    else if (/有核心|主次分明|聚焦|清楚/.test(raw)) lv = '高'
  }
  return { level: lv, why }
}

function buildRows({ title, signals, body, bodySignals, answers, source = 'title' }) {
  const t = signals ?? {}
  const tags = tagsOf(t)
  const promise = promiseOf(t)
  const bodyType = text(body?.type) || null
  const bodyQ = level(body?.qualityLevel)
  const bodyA = level(body?.atmosphereLevel)
  const focus = focusInfo(bodySignals)
  const audience = answerValue(answers, 'audience')
  const typeP = text(promise.type) || null
  const qP = level(promise.quality)
  const aP = level(promise.atmosphere)
  const sameType = typeMatch(typeP, bodyType)
  const qCmp = compareLevels(qP, bodyQ)
  const aSame = aP && bodyA ? aP === bodyA : null
  const quote = title ? [{ source, quote: title }] : []

  // ── attract：吸睛/抢量（只有标题侧）──
  let attractLevel = null
  if (t.type || tags.length) {
    if (t.type === '乱七八糟缝合式' || tags.length >= 3) attractLevel = '高'
    else if (t.type === '正儿八经总结式' || t.type === '不知所谓抒情式') attractLevel = '低'
    else attractLevel = '中'
  }
  const attractBad =
    t.type === '乱七八糟缝合式' ||
    ['正儿八经总结式', '不知所谓抒情式'].includes(t.type) ||
    sameType === false ||
    aSame === false
  const attractConf = t.type && tags.length && bodyType ? (audience ? '高' : '中') : '低'
  const attract = side(
    attractLevel,
    attractBad ? '-' : '+',
    attractConf,
    quote,
    tags.length
      ? `标题标签 ${tags.length} 个${attractBad ? '，且与正文/读者预期有错位' : ''}`
      : '标题类型/标签未给',
  )

  // ── type：类型 ──
  let typeTitle = side(null)
  let typeArticle = side(null)
  if (typeP && bodyType) {
    if (sameType) {
      typeTitle = side('低', '+', '中', quote, '标题类型与正文类型对得上')
      typeArticle = side('低', '+', '中', [ev('answers', 'genre', bodyType)], '正文类型明确')
    } else {
      const articleWeak = bodyQ === '低' || focus.level === '低'
      typeTitle = side('高', '-', '中', quote, `标题承诺「${typeP}」，正文实际「${bodyType}」`)
      typeArticle = side(articleWeak ? '中' : '低', articleWeak ? '-' : '+', '低', [ev('answers', 'genre', bodyType)], '正文自身类型存在；是否该改标题/正文由 DSH 判')
    }
  } else if (typeP && !bodyType) {
    typeTitle = side('中', '-', '低', quote, '标题承诺了类型，但正文实际类型未给')
  } else if (!typeP && bodyType) {
    typeArticle = side('低', '+', '中', [ev('answers', 'genre', bodyType)], '正文类型明确，但标题没给类型承诺')
  }

  // ── quality：质量（标题预期 vs 正文实际；正文侧看绝对质量）──
  const qualityTitle = qCmp
    ? side(qCmp.level, qCmp.direction, qP && bodyQ ? '中' : '低', quote, qCmp.why)
    : side(null)
  const qualityArticle = bodyQ
    ? side(
      bodyQ === '低' ? '高' : bodyQ === '中' ? '中' : '低',
      bodyQ === '高' ? '+' : '-',
      '中',
      [ev('scores', 'measured', bodyQ)],
      `正文分项质量档：${bodyQ}`,
    )
    : side(null)

  // ── atmosphere：氛围 ──
  let atmosTitle = side(null)
  let atmosArticle = side(null)
  if (aP && bodyA) {
    if (aSame) {
      atmosTitle = side('低', '+', '中', quote, '标题氛围与正文整体氛围对得上')
      atmosArticle = side('低', '+', '中', [ev('scores', 'atmos', bodyA)], '正文氛围明确')
    } else {
      const articleWeak = bodyQ === '低' || focus.level === '低'
      atmosTitle = side('高', '-', '中', quote, `标题氛围「${aP}」，正文实际「${bodyA}」`)
      atmosArticle = side(articleWeak ? '中' : '低', articleWeak ? '-' : '+', '低', [ev('scores', 'atmos', bodyA)], '正文自身有氛围；是否错位由 DSH 判')
    }
  } else if (aP && !bodyA) {
    atmosTitle = side('中', '-', '低', quote, '标题给了氛围承诺，但正文氛围未测')
  } else if (!aP && bodyA) {
    atmosArticle = side('中', '-', '低', [ev('scores', 'atmos', bodyA)], '正文氛围偏弱/未定')
  }

  // ── promiseDensity：承诺密度（1.3 缝合式）──
  const tagCount = tags.length
  const densityTitle = tagCount
    ? side(
      tagCount >= 3 ? '高' : tagCount === 2 ? '中' : '低',
      tagCount >= 2 ? '-' : '+',
      tagCount >= 3 ? '中' : '低',
      quote,
      `标题有 ${tagCount} 个不同的类型/热点/情绪承诺${tagCount >= 3 ? '，容易互相稀释' : ''}`,
    )
    : side(null)
  const densityArticle = focus.level
    ? side(
      focus.level === '低' ? '高' : focus.level === '中' ? '中' : '低',
      focus.level === '高' ? '+' : '-',
      '低',
      [ev('bodySignals', 'focus', focus.level)],
      focus.why || '正文焦点临时读数（待 2.核心/3.详略 校准）',
    )
    : side(null)

  return [
    row('attract', '吸睛/抢量', attract, null),
    row('type', '类型', typeTitle, typeArticle),
    row('quality', '质量', qualityTitle, qualityArticle),
    row('atmosphere', '氛围', atmosTitle, atmosArticle),
    row('promiseDensity', '承诺密度', densityTitle, densityArticle),
  ]
}

function missingFor({ title, signals, body, bodySignals, answers, synopsis, synopsisSignals }) {
  const missing = []
  const followUp = []
  if (!title) {
    return {
      missing: ['title'],
      followUp: [{ id: 'title', reason: '没有标题，标题节不评', priority: 'core' }],
    }
  }
  if (!text(body?.type) && !text(answerValue(answers, 'genre'))) {
    missing.push('genre')
    followUp.push({ id: 'genre', reason: '没有文章类型，类型轴只能未测', priority: 'core' })
  }
  const tags = tagsOf(signals)
  const promise = promiseOf(signals)
  if (!signals || (!signals.type && !tags.length && !promise.type)) {
    missing.push('titleSignals')
    for (const id of ['title_type', 'title_tags', 'title_promise']) {
      followUp.push({ id, reason: '标题侧信号未给，标题/类型/氛围只能未测', priority: 'core' })
    }
  }
  if (!level(body?.qualityLevel)) {
    missing.push('body.quality')
    followUp.push({ id: 'body_quality', reason: '正文质量档未给，质量行只能未测', priority: 'optional' })
  }
  if (!level(body?.atmosphereLevel)) {
    missing.push('body.atmosphere')
    followUp.push({ id: 'body_atmosphere', reason: '正文氛围档未给，氛围行只能未测', priority: 'optional' })
  }
  if (!focusInfo(bodySignals).level) {
    missing.push('bodySignals.focus')
    followUp.push({ id: 'body_focus', reason: '正文焦点是临时读数，未给则承诺密度文章侧未测', priority: 'optional' })
  }
  if (synopsis && !synopsisSignals) {
    missing.push('synopsisSignals')
    followUp.push({ id: 'synopsis_checks', reason: '有简介但没有简介信号，简介表大多未测', priority: 'optional' })
  }
  return { missing: [...new Set(missing)], followUp: uniqueById(followUp) }
}

function uniqueById(list) {
  const seen = new Set()
  return (list ?? []).filter((x) => {
    const id = x?.id
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function buildSynopsis({ synopsis, synopsisSignals, body, bodySignals, answers }) {
  if (!synopsis) return null
  const s = synopsisSignals ?? {}
  const hasSignals = Boolean(s.type || (Array.isArray(s.tags) && s.tags.length) || s.promise)
  const checks = s.checks ?? {}
  let rows
  if (hasSignals) {
    rows = buildRows({ title: synopsis, signals: s, body, bodySignals, answers, source: 'synopsis' })
  } else {
    const hookRaw = checks.hook
    const hookLevel =
      hookRaw === true ? '中'
        : level(hookRaw) ?? (typeof hookRaw === 'string' && /强|有|能|勾/.test(hookRaw) ? '中' : null)
    rows = [
      row('attract', '吸睛/抢量', side(hookLevel, '+', '低', [{ source: 'synopsis', quote: synopsis }], hookLevel ? '简介钩子（四检查之一）' : '简介信号未给'), null),
      row('type', '类型', side(null), side(null)),
      row('quality', '质量', side(null), side(null)),
      row('atmosphere', '氛围', side(null), side(null)),
      row('promiseDensity', '承诺密度', side(null), side(null)),
    ]
  }
  const missing = []
  const followUp = []
  if (!hasSignals) {
    missing.push('synopsisSignals')
    followUp.push({ id: 'synopsis_checks', reason: '简介信号未给，简介表大多未测', priority: 'optional' })
  }
  return { depth: '全文', rows, missing, followUp: uniqueById(followUp), checks }
}

/**
 * @param {object} input
 * @param {string} [input.title]
 * @param {string} [input.synopsis]
 * @param {object} [input.answers] { genre, audience, authorStage, ... }
 * @param {object} [input.titleSignals] { type, tags, promise:{type,quality,atmosphere} }
 * @param {object} [input.synopsisSignals] { type, tags, promise, checks:{coreClue,hook,climaxDirection,association} }
 * @param {object} [input.bodySignals] { focus:{level,why} | level }
 * @param {object} [input.body] { type, qualityLevel, atmosphereLevel }
 */
export function buildReaderExperience({
  title = '',
  synopsis = '',
  answers = {},
  titleSignals = null,
  synopsisSignals = null,
  bodySignals = null,
  body = {},
} = {}) {
  const a = answers && typeof answers === 'object' ? answers : {}
  const bodyObj = body && typeof body === 'object' ? body : {}
  const titleExp = title
    ? (() => {
      const rows = buildRows({ title, signals: titleSignals, body: bodyObj, bodySignals, answers: a })
      const miss = missingFor({ title, signals: titleSignals, body: bodyObj, bodySignals, answers: a, synopsis, synopsisSignals })
      return { depth: '全文', rows, missing: miss.missing, followUp: miss.followUp }
    })()
    : null
  const synExp = buildSynopsis({ synopsis, synopsisSignals, body: bodyObj, bodySignals, answers: a })
  const missing = [...new Set([...(titleExp?.missing ?? ['title']), ...(synExp?.missing ?? [])])]
  const followUp = uniqueById([...(titleExp?.followUp ?? []), ...(synExp?.followUp ?? [])])
  const action = title || synopsis
    ? {
      direction:
        '优先处理高档负向的轴：标题侧高→先考虑标题是否误导；文章侧高→先看正文是否兑现；两边都高时不要单边定责。承诺密度高时再看正文有没有核心。',
      boundary: [
        '只作数据，不改分、不动 R/C/factor',
        '不逐段搜标题词；标题是全文级信号',
        '低档=影响小，不是没问题；未测=没证据，不是没问题',
        '不替 DSH 决定改标题还是改文章',
        '不预测真实流量/点击率',
      ],
    }
    : null
  return { title: titleExp, synopsis: synExp, missing, followUp, action }
}

export default { buildReaderExperience }
