/**
 * 插件 ↔ DSH 的提问目录加载与过滤。
 *
 * 目录内容在 lib/interaction.json；这里只做三件事：
 *   1. 加载并校验
 *   2. 按 section / mode / phase / answers / asked 过滤
 *   3. 返回给 lt_ask 的结构
 *
 * 插件不存对话状态；`answers`、`asked` 都由 DSH 传进来。
 */
import { readFileSync } from 'node:fs'

const CATALOG_URL = new URL('./interaction.json', import.meta.url)

export const CATALOG = JSON.parse(readFileSync(CATALOG_URL, 'utf8'))

const OWNERS = new Set(['user', 'dsh'])
const PRIORITIES = new Set(['core', 'optional'])
const KINDS = new Set(['text', 'enum', 'array', 'object'])
const OPS = new Set(['present', 'empty', 'in', 'equals'])

const unwrap = (v) => (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v)

function pathValue(answers, path) {
  const parts = String(path ?? '').replace(/^answers\./, '').split('.').filter(Boolean)
  let cur = answers
  for (const part of parts) cur = cur?.[part]
  return unwrap(cur)
}

function hasValue(v) {
  if (v == null) return false
  if (Array.isArray(v)) return v.length > 0
  return String(v).trim() !== ''
}

function whenOk(when, { mode, answers }) {
  if (!when) return true
  if (Array.isArray(when.mode) && !when.mode.includes(mode)) return false
  if (when.field) {
    const v = pathValue(answers, when.field)
    if (when.op === 'present' && !hasValue(v)) return false
    if (when.op === 'empty' && hasValue(v)) return false
    if (when.op === 'equals' && String(v) !== String(when.value)) return false
    if (when.op === 'in' && !(Array.isArray(when.value) && when.value.map(String).includes(String(v)))) return false
  }
  return true
}

/**
 * @param {{section?:string,mode?:'read'|'create',answers?:object,asked?:string[],phase?:'before'|'after'}} [input]
 */
export function getCatalog({
  section = 'title',
  mode = 'read',
  answers = {},
  asked = [],
  phase = 'before',
} = {}) {
  const sec = CATALOG.sections?.[section]
  if (!sec) {
    return {
      version: CATALOG.version ?? null,
      section,
      label: section,
      intro: '',
      flow: Array.isArray(CATALOG.flow) ? CATALOG.flow : [],
      phase,
      questions: [],
      dshTasks: [],
      done: true,
      error: `没有这一节：${section}`,
    }
  }

  const m = mode === 'create' ? 'create' : 'read'
  const askedSet = new Set((Array.isArray(asked) ? asked : []).map(String))
  const source = phase === 'after' ? (sec.feedback ?? []) : (sec.questions ?? [])
  const questions = source
    .filter((q) => !askedSet.has(q.id) && whenOk(q.when, { mode: m, answers }))
    .map((q) => ({ ...q }))
  const dshTasks = phase === 'after'
    ? []
    : (sec.dshTasks ?? [])
      .filter((t) => !askedSet.has(t.id) && whenOk(t.when, { mode: m, answers }))
      .map((t) => ({ ...t }))

  return {
    version: CATALOG.version ?? null,
    section,
    label: sec.label ?? section,
    intro: sec.intro ?? '',
    flow: Array.isArray(CATALOG.flow) ? CATALOG.flow : [],
    phase,
    questions,
    dshTasks,
    done: !questions.some((q) => q.priority === 'core'),
  }
}

/**
 * 目录体检：返回问题列表（空数组 = 通过）。
 * 运行时不做强制抛错；测试和发版前用它。
 */
export function validateCatalog(catalog = CATALOG) {
  const problems = []
  if (!catalog || typeof catalog !== 'object') return ['目录不是对象']
  if (!catalog.sections || typeof catalog.sections !== 'object') return ['缺 sections']
  if (catalog.flow && (!Array.isArray(catalog.flow) || catalog.flow.some((x) => typeof x !== 'string'))) {
    problems.push('flow 应为字符串数组')
  }

  const seen = new Set()
  for (const [sectionId, section] of Object.entries(catalog.sections)) {
    if (!section || typeof section !== 'object') {
      problems.push(`${sectionId}: section 不是对象`)
      continue
    }
    const groups = [
      ['questions', section.questions ?? []],
      ['dshTasks', section.dshTasks ?? []],
      ['feedback', section.feedback ?? []],
    ]
    for (const [groupName, list] of groups) {
      if (!Array.isArray(list)) {
        problems.push(`${sectionId}.${groupName}: 不是数组`)
        continue
      }
      for (const item of list) {
        const where = `${sectionId}.${groupName}.${item?.id ?? '?'}`
        if (!item?.id) {
          problems.push(`${where}: 缺 id`)
          continue
        }
        const key = `${sectionId}:${item.id}`
        if (seen.has(key)) problems.push(`${where}: id 重复`)
        seen.add(key)
        if (!OWNERS.has(item.owner)) problems.push(`${where}: owner 非 user/dsh`)
        if (!PRIORITIES.has(item.priority)) problems.push(`${where}: priority 非 core/optional`)
        if (!KINDS.has(item.kind)) problems.push(`${where}: kind 非 text/enum/array/object`)
        if (!item.mapsTo) problems.push(`${where}: 缺 mapsTo`)
        if (groupName === 'dshTasks') {
          if (!item.instruction) problems.push(`${where}: dshTask 缺 instruction`)
        } else if (!item.ask) {
          problems.push(`${where}: 缺 ask`)
        }
        if (item.phase && !['before', 'after'].includes(item.phase)) problems.push(`${where}: phase 非 before/after`)
        if (groupName === 'feedback' && item.phase !== 'after') problems.push(`${where}: feedback 的 phase 应为 after`)
        if (item.when) {
          if (item.when.mode && !Array.isArray(item.when.mode)) problems.push(`${where}: when.mode 应为数组`)
          if (item.when.op && !OPS.has(item.when.op)) problems.push(`${where}: when.op 不支持`)
          if (item.when.op && !item.when.field) problems.push(`${where}: when.op 缺 field`)
        }
      }
    }
  }
  return problems
}

export default { CATALOG, getCatalog, validateCatalog }
