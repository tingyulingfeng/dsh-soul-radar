#!/usr/bin/env node
/**
 * 发布前文档体检（作者 2026-12-10 要求）：
 * 每次更新前，检查发布平台仓库里的其他文档有没有需要一并更新的——
 * 否则爬虫抓到的还是旧版本号、旧内容。
 *
 * 检查项：
 *   ① README 里出现当前版本号（至少一处）
 *   ② CHANGELOG 里有当前版本的 `## <版本>` 段
 *   ③ 其他文档（根目录 *.md 与 docs/*.md）里，凡是「最近更新 / 当前版本 / 本版」这类
 *      字样旁边出现的版本号，必须等于当前版本（否则是旧快照）
 *   ④ 文档里不该残留「开发中」字样（发布前要改成正式段）
 *   ⑤ package.json 的 description / keywords 里要有插件名（灵魂雷达）与英文名
 *
 * 用法：node check-docs.mjs          → 只检查，打印问题
 *       node check-docs.mjs --fix    → 不自动改，提示怎么改（保守）
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
const version = pkg.version
const problems = []
const info = []

// 历史记录类文档（每个条目记的是当时的快照）不参与「最新版本」检查
const HISTORICAL = new Set(['docs/数据基线.md'])
const mdFiles = []
for (const f of readdirSync(here)) {
  if (f.endsWith('.md')) mdFiles.push({ name: f, path: join(here, f) })
}
const docsDir = join(here, 'docs')
if (existsSync(docsDir)) {
  for (const f of readdirSync(docsDir)) {
    if (f.endsWith('.md')) mdFiles.push({ name: `docs/${f}`, path: join(docsDir, f) })
  }
}

// ① README
const readme = mdFiles.find((m) => m.name === 'README.md')
if (!readme) problems.push('缺 README.md')
else {
  const t = readFileSync(readme.path, 'utf8')
  if (!t.includes(version)) problems.push(`README.md 里没有当前版本号 ${version}`)
  else info.push(`README 含 ${version}`)
}

// ② CHANGELOG
const cl = mdFiles.find((m) => m.name === 'CHANGELOG.md')
if (!cl) problems.push('缺 CHANGELOG.md')
else {
  const t = readFileSync(cl.path, 'utf8')
  if (!new RegExp(`^##\\s+${version.replace(/\./g, '\\.')}`, 'm').test(t)) {
    problems.push(`CHANGELOG.md 里没有 ${version} 的段落`)
  } else info.push(`CHANGELOG 有 ${version} 段`)
  if (new RegExp(`^##\\s+${version.replace(/\./g, '\\.')}[^\\n]*开发中`, 'm').test(t)) {
    problems.push(`CHANGELOG 的 ${version} 还标着「开发中」`)
  }
}

// ③ 旧版本号出现在「最新/当前」语境
const VERSION_RE = /0\.\d+\.\d+/g
const CONTEXT_RE = /(最近更新|当前版本|本版|latest|最新|现在这版|已发布)/i
for (const m of mdFiles) {
  if (m.name === 'CHANGELOG.md' || HISTORICAL.has(m.name)) continue
  const lines = readFileSync(m.path, 'utf8').split('\n')
  for (const [i, line] of lines.entries()) {
    const ctx = CONTEXT_RE.test(line)
    if (!ctx) continue
    const vs = line.match(VERSION_RE) ?? []
    for (const v of vs) {
      if (v !== version) problems.push(`${m.name}:${i + 1} 「最新/当前」语境里是旧版本 ${v}（当前 ${version}）`)
    }
  }
}

// ④ 其余文档里残留「开发中」
for (const m of mdFiles) {
  if (m.name === 'CHANGELOG.md') continue
  const t = readFileSync(m.path, 'utf8')
  // 「不写开发中」这种是规则说明，不算残留
  const bad = t.split('\n').filter((line) => /开发中/.test(line) && !/不写|不许|不标|不该|残留|改成/.test(line))
  if (bad.length) problems.push(`${m.name} 里还有「开发中」字样（发布前要改成正式口径）`)
}

// ⑤ 包元数据
if (!/灵魂雷达/.test(pkg.description ?? '')) problems.push('package.json description 里没有「灵魂雷达」')
if (!/soul-radar/i.test((pkg.keywords ?? []).join(','))) problems.push('package.json keywords 里没有 soul-radar')


// ⑥ 简介体检：package.json description、README 开头、GitHub 仓库描述
const desc = String(pkg.description ?? '')
if (!/灵魂雷达/.test(desc)) problems.push('package.json description 里没有「灵魂雷达」')
if (!/DSH/.test(desc)) problems.push('package.json description 里没有「DSH」')
if (desc.length < 20) problems.push('package.json description 太短（<20 字）')
if (desc.length > 200) problems.push('package.json description 太长（>200 字，npm 页面会截断）')

if (readme) {
  const head = readFileSync(readme.path, 'utf8').split('\n').slice(0, 15).join('\n')
  if (!/灵魂雷达/.test(head)) problems.push('README 开头 15 行里没有「灵魂雷达」——爬虫和第一次看的人先读这里')
  if (!/Soul Radar/i.test(head)) problems.push('README 开头 15 行里没有英文名「Soul Radar」')
}

// GitHub 仓库描述：有 token 才查（发布时通常有）
const token = process.env.GITHUB_TOKEN
if (token) {
  try {
    const res = await fetch('https://api.github.com/repos/tingyulingfeng/dsh-soul-radar', {
      headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'check-docs', Accept: 'application/vnd.github+json' },
    })
    if (res.ok) {
      const repo = await res.json()
      const rd = String(repo.description ?? '')
      if (!/灵魂雷达/.test(rd)) problems.push('GitHub 仓库描述里没有「灵魂雷达」')
      if (!/DSH/.test(rd)) problems.push('GitHub 仓库描述里没有「DSH」')
      if (rd.length < 20) problems.push('GitHub 仓库描述太短（<20 字）')
      info.push('GitHub 描述已查：' + (rd.slice(0, 30) || '（空）'))
    } else info.push('GitHub 描述查询失败（' + res.status + '），跳过')
  } catch (e) { info.push('GitHub 描述查询出错，跳过：' + e.message) }
} else info.push('未设 GITHUB_TOKEN，跳过 GitHub 仓库描述检查')


// ⑦ 判据条数一致性：文档里凡「判据表…N 条」都要和 lt_rules 的实际条数对上
{
  const { summary } = await import('./lib/core.js')
  const s = summary()
  const allowed = new Set([
    s.total, s.byStatus.final, s.byStatus.todo, s.byStatus.test, s.byStatus.overturned,
    s.bySide.score, s.bySide.bonus, s.bySide.reading,
  ])
  for (const m of mdFiles) {
    // CHANGELOG 记的是「当时是几条」，属历史，不参与当前条数检查
    if (HISTORICAL.has(m.name) || m.name === 'CHANGELOG.md') continue
    const lines = readFileSync(m.path, 'utf8').split('\n')
    for (const [i, line] of lines.entries()) {
      if (!/判据/.test(line)) continue
      for (const hit of line.matchAll(/(\d+)\s*条/g)) {
        const n = Number(hit[1])
        if (!allowed.has(n)) {
          problems.push(`${m.name}:${i + 1} 判据条数对不上：写了 ${n} 条，实际 ${s.total} 条（定稿 ${s.byStatus.final}、待测 ${s.byStatus.test}、待建 ${s.byStatus.todo}、已推翻 ${s.byStatus.overturned}）`)
        }
      }
    }
  }
  info.push(`判据实际 ${s.total} 条（定稿 ${s.byStatus.final} / 待测 ${s.byStatus.test} / 待建 ${s.byStatus.todo} / 推翻 ${s.byStatus.overturned}）`)
}

console.log(`\n发布前文档体检 · 当前版本 ${version}\n`)
for (const s of info) console.log(`  ✓ ${s}`)
if (!problems.length) {
  console.log('\n  全部通过：仓库文档与当前版本一致。\n')
  process.exit(0)
}
console.log('')
for (const p of problems) console.log(`  ✗ ${p}`)
console.log(`\n  发现 ${problems.length} 个问题——先改文档再发布（爬虫抓的是文档，不是 package.json）。\n`)
process.exit(1)
