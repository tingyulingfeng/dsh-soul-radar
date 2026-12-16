/**
 * 灵魂雷达（Soul Radar）· 文章情绪解析与输出辅助插件 —— 一个模拟读者的 DSH bundle。
 *
 * Three tools, no daemon, no Python, no absolute paths: the sample data ships
 * inside the package and is located with `import.meta.url`, so the bundle works
 * from any install location.
 *
 * The host requires every tool to declare `output: { schema, render }`: execute
 * returns a value shaped by the schema, and render turns that value into
 * content. Returning a bare content array is rejected at activation.
 *
 * @module dsh-soul-radar
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { allRules, summary } from './lib/core.js'
import { parseAnnotation } from './lib/annotation.js'
import { renderSchemaDoc } from './lib/schema-doc.js'
import { scorePiece } from './lib/score.js'
import { getCatalog } from './lib/interaction.js'

const HERE = dirname(fileURLToPath(import.meta.url))

/**
 * 引擎指纹：进程载入时记一次 `lib/*.js` 里最新的 mtime。
 *
 * 为什么要它：ESM 模块一旦 import 就常驻进程缓存，改 `lib/` 不会热生效。
 * 2026-11-14 深夜实测就撞了——磁盘 23:34 改的 `joke.js`/`theme.js`，宿主跑的
 * 还是 22:10 载入的旧代码，作者因此把「改好了」看成「没生效」。报告必须自己说清
 * 「跑的是哪一版、是不是过期了」，否则后面每次实测都白讨论。
 */
function libFingerprint() {
  const dir = join(HERE, 'lib')
  let newest = 0
  try {
    for (const f of readdirSync(dir)) {
      const m = statSync(join(dir, f)).mtimeMs
      if (m > newest) newest = m
    }
  } catch {
    /* lib 目录读不到就当作没有指纹 */
  }
  return newest
}

const LOADED_AT = Date.now()
const LOADED_FP = libFingerprint()

function pkgVersion() {
  try {
    return JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).version ?? '?'
  } catch {
    return '?'
  }
}
const VERSION = pkgVersion()

const hhmm = (ms) => new Date(ms).toTimeString().slice(0, 5)

/** 抬头那一行：跑了哪一版、是不是过期。 */
function engineLine() {
  const nowFp = libFingerprint()
  const loaded = `引擎 v${VERSION}（进程载入于 ${hhmm(LOADED_AT)}）`
  if (nowFp > LOADED_FP + 1) {
    return (
      `> ⚠️ ${loaded}，但磁盘上的 \`lib/\` 在 ${hhmm(nowFp)} 又更新过——` +
      '**这一份读数仍是旧代码算的，重启 DSH 才会用上新版**。\n\n'
    )
  }
  return `> ${loaded}\n\n`
}


/** Cordis plugin name. */
export const name = 'soul-radar'
/** This plugin registers tools and nothing else. */
export const inject = ['tools']

/**
 * Every tool returns one block of text; the report is Markdown.
 *
 * These are already-compiled JSON Schemas, not the author-facing shorthand.
 * `defineTool()` normally compiles the shorthand via
 * `parameterSchemaSpecToJsonSchema` / `valueSchemaSpecToJsonSchema`, but this
 * bundle registers through `ctx.tools.register()` directly — importing
 * `@deepseek-ai/dsh-tools` would need module resolution this package does not
 * have. So the shapes below must be what the model-facing API expects.
 */
const OUTPUT = {
  schema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Markdown the agent reads.' },
      json: { type: 'string', description: 'Full structured reading as JSON text (anchors/readings/l1/l2/checks/depth), not inlined in text.' },
    },
    required: ['text'],
  },
  render: (_args, value) => [{ type: 'text', text: value.text }],
}

/**
 * Build the model-facing parameter schema for one tool.
 *
 * Byte-for-byte the shape `parameterSchemaSpecToJsonSchema` produces:
 *
 *   { type: "object", properties, ...(required ? { required } : {}) }
 *
 * Note the conditional: with no required arguments the compiler omits the key
 * entirely rather than emitting `required: []`. Keeping that exact avoids a
 * schema the host has never round-tripped.
 */
function params(properties, required = []) {
  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
  }
}

/** 可选 JSON 参数：接受对象或 JSON 字符串；坏 JSON 返回 __error 给 execute 转成提示。 */
function parseObj(value, label) {
  if (value == null || value === '') return null
  if (typeof value === 'object') return value
  try {
    return JSON.parse(String(value))
  } catch (e) {
    return { __error: `${label} 不是合法 JSON：${e.message}` }
  }
}

/**
 * The demo report, read from disk.
 *
 * It used to be computed live from a bundled sample. That meant shipping a
 * published short story — the full text plus six annotation files — inside an
 * npm package, which is not a thing to do. The article is gone from the
 * distribution; what remains is the report it once produced, with a banner that
 * says so.
 *
 * The fixtures stay in `test/fixtures/`, outside `files`, so the test suite can
 * still exercise the real pipeline end to end.
 */
function demoReport() {
  return readFileSync(join(HERE, 'lib', 'demo-report.md'), 'utf8')
}

/**
 * Register the tools.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  // ── score a piece ────────────────────────────────────────────
  ctx.tools.register({
    name: 'lt_score',
    description:
      'Read a piece the way a reader would and return the reading data plus a report. ' +
      '\n\n' +
      '**The article is the only required input.** Do not ask them to split it into paragraphs ' +
      'or to annotate it; that is your work. Title/synopsis/genre/audience/authorStage are ' +
      'optional context: call `lt_ask` first for the short human question catalog, ask one ' +
      'question at a time with examples and an explicit skip option, then pass the answers back. ' +
      'Never ask the user for annotation fields or internal key names. ' +
      '\n\n' +
      '**Split before you score.** Paragraph boundaries are themselves measured — atmosphere ' +
      'reads the swing between paragraphs, link reads whether one paragraph reaches the next, ' +
      'and paragraph length feeds the reading-experience coefficient. So if `body` has no line ' +
      'breaks, split it yourself first and pass one paragraph per line. ' +
      'A whole piece passed as one block is still scored and plainly labelled — it is not ' +
      'refused — but paragraph structure, paragraph length and the reading-experience ' +
      'coefficient all come out as bad as they can be, so the number describes the missing ' +
      'split more than it describes the writing.',

    parameters: params({
      title: { type: 'string', description: 'Article title. Optional.' },
      synopsis: { type: 'string', description: 'Optional synopsis / blurb. Treated as a larger title (阅读体验 1.3).' },
      genre: { type: 'string', description: 'Optional actual article genre, e.g. 修仙爽文 / 体育竞技·正统热血.' },
      audience: { type: 'string', description: 'Optional target reader group, e.g. 男频爽文读者 / 体育竞技读者.' },
      authorStage: { type: 'string', description: 'Optional author stage: 新人 / 已有流量/大佬 / 不确定.' },
      answers: {
        type: 'string',
        description:
          'Optional JSON object of human answers collected via `lt_ask`: title, synopsis, genre, audience, authorStage, ' +
          'feedback. Plain strings or {value, source} both accepted. Explicit `answers` win over the top-level aliases.',
      },
      titleSignals: {
        type: 'string',
        description:
          'Optional JSON object of the DSH reading of the title: { type, tags, promise:{ type, quality, atmosphere } }. ' +
          'Do not ask the user to classify the title; DSH reads it first and only confirms when unsure.',
      },
      synopsisSignals: {
        type: 'string',
        description:
          'Optional JSON object for the synopsis: { type, tags, promise, checks:{ coreClue, hook, climaxDirection, association } }. ' +
          'Not every synopsis has all four checks; omit missing ones instead of forcing them.',
      },
      bodySignals: {
        type: 'string',
        description:
          'Optional JSON object of DSH readings: { focus:{ level, why }, qualityLevel:"高|中|低", atmosphereLevel:"高|中|低" }. ' +
          'The title section uses these for the article side; levels are yours to judge, not hard-coded from scores. ' +
          'focus is temporary and 2.核心/3.详略 will calibrate it later.',
      },
      coreSignals: {
        type: 'string',
        description:
          'Optional JSON object or array of DSH 2.核心 readings. Per unit: { unit, id, ' +
          'core:{ from, to, how, anchor, process }, deviation:{ level, why, evidence }, ' +
          'lines:[{ id, name, derivedFrom:[...], clues:[...] }], overload:{ level, kind, why }, ' +
          'sameLevel:{ type:"preempt|logic-axis|time-axis|direction-conflict", level, why } or [...], ' +
          'upper:{ level, contribution, why } }. ' +
          'core is the change process: how is required; a static core is the center anchor object (角色/物品/环境/事件). ' +
          '2.3.2 types are DSH readings; examples can be supplied later. ' +
          'The plugin uses core-depth for line unification and does not score this section.',
      },
      body: {
        type: 'string',
        description:
          'The article, one paragraph per line. The user pastes it as-is; if it arrives without ' +
          'line breaks you split it first (see above). Blank lines are ignored.',
      },
      annotation: {
        type: 'string',
        description:
          'Optional annotation as JSON, built from your own reading of the piece. ' +
          'Call `lt_schema` first and pass it this `body` — that returns the exact format with ' +
          'real copyable quotes. This description deliberately does not repeat it: two copies of ' +
          'a format drift apart, and the one you read would be the stale one. ' +
          'Top-level keys are paras, groups, lines, cards, hooks, carriers, chains, theme, ending, psych, devices; ' +
          'all are optional. ' +
          'Give only what you can honestly judge — anything omitted reports 未测 and leaves the ' +
          'denominator. Do not invent values to make the score complete.',
      },
      blocks: {
        type: 'string',
        description:
          'Optional. Long pieces only: comma-separated block numbers to render (e.g. "5,7"). ' +
          'The report always keeps 总分 / 分项 / 未测项 / 怎么跟他说, and adds the blocks you ask for. ' +
          'Use the 目录 at the top of a long report to pick block numbers instead of reading it all.',
      },
      ending: {
        type: 'string',
        description:
          'Optional ending annotation. It can also go inside `annotation` under the "ending" key; ' +
          'this argument is the older separate slot and still works.',
      },
      depth: {
        type: 'string',
        description:
          'Optional 0.5.15 depth: auto (default) | light | standard | full. `auto` first checks whether ' +
          'the text fits in one pass (capacity), then picks light/standard/full by cost-benefit. ' +
          '`light` skips the core tree; `standard` builds it but skips P5~P8 checks; `full` runs all ten layers + checks.',
      },
      maxTokens: {
        type: 'number',
        description: 'Optional capacity: token budget for one pass. Without this, depth is reported as 未测.',
      },
      maxParas: {
        type: 'number',
        description: 'Optional capacity: paragraph budget for one pass.',
      },
      tokenEstimate: {
        type: 'number',
        description: 'Optional capacity: DSH estimate of the text tokens; without it chars is used (conservative).',
      },
      canReadInOnePass: {
        type: 'boolean',
        description:
          'Optional capacity self-report. It is checked against the formula; a bare true/false without ' +
          'maxTokens/tokenEstimate/paras is not enough and is reported as capacity-mismatch/未测.',
      },
      goal: {
        type: 'string',
        description: 'Optional goal: quick | structure (default) | full; used by the cost-benefit recommendation.',
      },
    }, ['body']),

    output: OUTPUT,

    async execute(args) {
      const bodyRows = String(args.body ?? '')
        .split(/\n+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text, i) => ({ para: i + 1, text }))

      if (!bodyRows.length) {
        return { text: engineLine() + '没有收到正文。把文章按段落分行贴进来就行。' }
      }

      // A single long block means the caller did not split it — but that is not
      // a reason to refuse. "One long paragraph" is itself something this tool
      // measures: paragraph structure and the reading-experience coefficient
      // both read it directly, and refusing made the most severe case the one
      // case that never got scored. Score it as it came, and say what the number
      // is describing.
      let splitNote = ''
      if (bodyRows.length === 1 && bodyRows[0].text.length > 120) {
        const n = bodyRows[0].text.length
        splitNote =
          `> **这篇是一整段（${n} 字），没有分段。** 下面的读数是按原稿现在的样子算的：` +
          '段落结构、段长、整体阅读体验系数都按「一整段」计。\n' +
          '> 分段本身是测量项，所以这不是错误，是它现在的形态。' +
          '如果你按语义分好段再测一版，起伏和衔接才测得出来；两版对比着看更有用。\n\n'
      }

      // Parsing lives in lib/annotation.js: non-trivial because the wire format
      // is flattened for the agent and expanded back for the modules, and
      // because every problem is collected instead of thrown at the first one.
      const ann = parseAnnotation(args.annotation, bodyRows, args.ending)

      if (ann.problems.length) {
        return {
          text: engineLine() + '标注没读进去，先修这些问题再跑：\n\n' +
            ann.problems.map((p) => `- ${p}`).join('\n') +
            '\n\n正文已经收到，没有丢。' +
            (ann.supplied.length ? `\n已认出的部分：${ann.supplied.join('、')}` : '') +
            '\n\n完整的格式说明用 `lt_schema` 看。',
        }
      }

      const answersRaw = parseObj(args.answers, 'answers')
      const titleSignals = parseObj(args.titleSignals, 'titleSignals')
      const synopsisSignals = parseObj(args.synopsisSignals, 'synopsisSignals')
      const bodySignals = parseObj(args.bodySignals, 'bodySignals')
      const coreSignals = parseObj(args.coreSignals, 'coreSignals')
      const parseError = [answersRaw, titleSignals, synopsisSignals, bodySignals, coreSignals].find((x) => x?.__error)
      if (parseError) {
        return { text: engineLine() + parseError.__error + '\n\n修好 JSON 再跑；正文没有丢。' }
      }
      const answers = answersRaw && typeof answersRaw === 'object' && !Array.isArray(answersRaw)
        ? { ...answersRaw }
        : {}
      if (!answers.title && args.title) answers.title = args.title
      if (!answers.synopsis && args.synopsis) answers.synopsis = args.synopsis
      if (!answers.genre && args.genre) answers.genre = args.genre
      if (!answers.audience && args.audience) answers.audience = args.audience
      if (!answers.authorStage && args.authorStage) answers.authorStage = args.authorStage
      const unwrapAnswer = (v) => (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v)
      const title = String(unwrapAnswer(answers.title) ?? args.title ?? '')
      const synopsis = String(unwrapAnswer(answers.synopsis) ?? args.synopsis ?? '')

      const r = scorePiece({
        title,
        synopsis,
        answers,
        titleSignals,
        synopsisSignals,
        bodySignals,
        coreSignals,
        bodyRows,
        p1Rows: ann.p1Rows,
        foreshadowingRows: ann.foreshadowingRows,
        carrierRows: ann.carrierRows,
        logicRows: ann.logicRows,
        themeDecl: ann.themeDecl,
        endingRow: ann.endingRow,
        groupDecl: ann.groups,
        blocks: args.blocks ?? null,
        parasGranularity: ann.parasGranularity ?? null,
        annChains: ann.logicRows ?? [],
        annLyrics: ann.lyricRows ?? [],
        annUnits: ann.units ?? [],
        annUnitNotes: ann.unitNotes ?? [],
        psychRows: ann.psychRows,
        deviceRows: ann.deviceRows,
        cardRows: ann.cardRows,
        lineRows: ann.lineRows,
        chapters: ann.chapters ?? [],
        engine: { version: VERSION, loadedAt: LOADED_AT, fingerprintMs: LOADED_FP },
        depth: args.depth ?? 'auto',
        capacity: (() => {
          const capacity = {
            maxTokens: args.maxTokens,
            maxParas: args.maxParas,
            tokenEstimate: args.tokenEstimate,
            canReadInOnePass: args.canReadInOnePass,
          }
          return Object.values(capacity).some((v) => v !== undefined) ? capacity : null
        })(),
        goal: args.goal ?? 'structure',
      })

      // Say who did the reading when the reading is the caller's own.
      const note = ann.supplied.length
        ? `\n\n---\n\n> 标注是你自己写的（${ann.supplied.join('、')}），所以这份读数是**你的阅读**，` +
          '不是独立第三方的。引用分数时请说明这一点。'
        : ''
      return { text: engineLine() + splitNote + r.report + note, json: JSON.stringify(r.json) }
    },
  })

  // ── the human question catalog ───────────────────────────────
  ctx.tools.register({
    name: 'lt_ask',
    description:
      'Return the human-facing question catalog for a reading-experience section (currently `title`). ' +
      'Call this before `lt_score` when the user has not supplied title/synopsis/genre/audience/authorStage. ' +
      'Ask ONE question at a time with `ask_user_question`, with examples and an explicit skip/不确定 option; ' +
      'never dump the catalog on the user and never show internal field names. ' +
      '`dshTasks` are for you (read/infer/annotate), not questions for the user; confirm only when unsure. ' +
      'Pass the collected answers back into `lt_score.answers`; missing answers stay 未测 and must not be invented.',

    parameters: params({
      section: { type: 'string', description: 'Catalog section; defaults to `title`.' },
      mode: { type: 'string', description: 'read (default) | create. In read mode only the core questions are needed; create mode may also ask audience/authorStage.' },
      answers: { type: 'string', description: 'Optional JSON object of answers already collected, e.g. {"title":"...","genre":"修仙爽文"}.' },
      asked: { type: 'string', description: 'Optional JSON array of IDs already asked, e.g. ["title","genre"]; they are not returned again.' },
      phase: { type: 'string', description: 'before (default) for inputs; after for feedback/correction questions.' },
    }),

    output: OUTPUT,

    async execute(args) {
      const answers = parseObj(args.answers, 'answers')
      if (answers?.__error) return { text: engineLine() + answers.__error + '\n\n修好 JSON 再跑。' }
      const askedRaw = parseObj(args.asked, 'asked')
      if (askedRaw?.__error) return { text: engineLine() + askedRaw.__error + '\n\n修好 JSON 再跑。' }
      const asked = Array.isArray(askedRaw) ? askedRaw : []
      const c = getCatalog({
        section: args.section ?? 'title',
        mode: args.mode ?? 'read',
        answers: answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {},
        asked,
        phase: args.phase ?? 'before',
      })
      const L = []
      L.push(`# ${c.label}`)
      if (c.intro) L.push('', c.intro)
      if (c.error) L.push('', `目录出错：${c.error}`)
      if (c.flow?.length) {
        L.push('', '## 流程（照做，别漏）')
        c.flow.forEach((x) => L.push(`- ${x}`))
      }
      L.push('', `## 要问用户的（${c.questions.length}）`)
      if (!c.questions.length) L.push('（没有剩余问题）')
      c.questions.forEach((q, i) => L.push(`${i + 1}. [${q.priority === 'core' ? '核心' : '可选'}] ${q.ask}`))
      if (c.dshTasks.length) {
        L.push('', '## DSH 自己要做的（不要问用户）')
        c.dshTasks.forEach((t) => L.push(`- ${t.label ?? t.id}：${t.instruction}`))
      }
      L.push('', c.done ? '核心问题已齐。' : '还有核心问题没答。')
      L.push('', '## 机器可读目录（DSH 用；不要原样给用户）')
      L.push('```json')
      L.push(JSON.stringify(c, null, 2))
      L.push('```')
      return { text: engineLine() + L.join('\n'), json: JSON.stringify(c) }
    },
  })

  // ── the criteria themselves ──────────────────────────────────
  ctx.tools.register({
    name: 'lt_rules',
    description:
      'List every scoring criterion with its status and the evidence it rests on. ' +
      'Useful when a score needs justifying, or when deciding whether a rule is still provisional.',

    parameters: params({
      status: {
        type: 'string',
        description:
          'Only show rules with this status: 定稿 / 待核 / 待建 / 待测 / 已推翻. Omit for all.',
      },
    }),

    output: OUTPUT,

    async execute(args) {
      const want = args.status
      const rows = allRules()
        .map((x) => x.rule)
        .filter((r) => !want || r.status === want)

      const s = summary()
      const L = []
      L.push(engineLine().trim())
      L.push('')
      L.push(`共 ${s.total} 条判据：定稿 ${s.byStatus.final} / 待核 ${s.byStatus.review} / ` +
        `待测 ${s.byStatus.test} / 待建 ${s.byStatus.todo} / 已推翻 ${s.byStatus.overturned}。`)
      L.push(`分项 ${s.bySide.score} 条、额外加分 ${s.bySide.bonus} 条、` +
        `只出读数不进分 ${s.bySide.reading} 条（心理五类 / 节点三手段 / 十步顺序）。`)
      L.push('')
      for (const r of rows) {
        L.push(`- **${r.id}** [${r.status}] ${r.desc ?? ''}`)
        if (r.basis) L.push(`  - 依据：${r.basis}`)
        if (r.note) L.push(`  - 备注：${String(r.note).replace(/\n/g, ' ')}`)
      }
      return { text: L.join('\n') }
    },
  })

  // ── the annotation format ────────────────────────────────────
  ctx.tools.register({
    name: 'lt_schema',
    description:
      'Show the annotation format `lt_score` accepts, with a worked example and the enum values. ' +
      'Pass the same `body` you are about to score and every example quote is a real slice of it, ' +
      'so copying the example actually works. ' +
      'Call this before writing an annotation for the first time, or when `lt_score` reports a format problem.',

    parameters: params({
      body: {
        type: 'string',
        description:
          'Optional. Pass the article you are about to score; the examples become real quotes ' +
          'from it. Omit it and the examples are placeholders that will not resolve.',
      },
    }),

    output: OUTPUT,

    async execute(args) {
      const bodyRows = String(args.body ?? '')
        .split(/\n+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text, i) => ({ para: i + 1, text }))
      return { text: engineLine() + renderSchemaDoc(bodyRows) }
    },
  })

  // ── the bundled sample ───────────────────────────────────────
  ctx.tools.register({
    name: 'lt_demo',
    description:
      'Show a saved report from a real article, so you can see what a report looks like before ' +
      'supplying a piece. The article itself is not in the package — the output is an archive, ' +
      'not an analysis of anything the user sent, and it says so at the top.',

    parameters: params({}),

    output: OUTPUT,

    async execute() {
      return { text: engineLine() + demoReport() }
    },
  })
}
