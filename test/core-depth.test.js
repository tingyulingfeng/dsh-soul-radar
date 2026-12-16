/**
 * 2.核心判据模型：核心=更深层暗线（多一次推导），不是明线/任意暗线。
 * 用作者 2.2 的橡皮例子和打斗真双核例子做回归。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyCore, CORE_DEPTH_CRITERIA } from '../lib/core-depth.js'

test('橡皮例子：两条明线+两条暗线汇到关系进展，单核心（伪双线）', () => {
  const r = classifyCore([
    { id: 'act-a', name: '主角动作', derivedFrom: [] },
    { id: 'act-b', name: '同桌动作', derivedFrom: [] },
    { id: 'psy-a', name: '主角心理', derivedFrom: ['act-a'], clues: ['主角看到她伸手又缩回去'] },
    { id: 'psy-b', name: '同桌心理', derivedFrom: ['act-b'], clues: ['同桌碰到橡皮像受惊的小鹿'] },
    { id: 'rel', name: '两人关系进展', derivedFrom: ['psy-a', 'psy-b'], clues: ['她接过后埋头擦、递回时又缩手'] },
  ])
  assert.equal(r.status, '定')
  assert.equal(r.kind, 'single')
  assert.equal(r.core.id, 'rel')
  assert.equal(r.unified, true)
  assert.equal(r.derivable, true)
  assert.equal(r.depth, 3)
  assert.equal(r.pseudoDual, true)
  assert.equal(r.surfaceLines.length, 2)
  assert.equal(r.darkLines.length, 2)
  assert.match(r.why, /多 2 次推导/)
})

test('打斗例子：两个最强过程并列，无共同更上层，真双核', () => {
  const r = classifyCore([
    { id: 'battle', name: '战斗', derivedFrom: [] },
    { id: 'break', name: '突破瓶颈', derivedFrom: [] },
    { id: 'effort', name: '全靠努力', derivedFrom: ['battle'], clues: ['战斗里主角自己撑下来'] },
    { id: 'master', name: '师傅指点重要', derivedFrom: ['break'], clues: ['突破瓶颈靠师傅一句点醒'] },
  ])
  assert.equal(r.status, '问题')
  assert.equal(r.kind, 'true-dual')
  assert.equal(r.core, null)
  assert.equal(r.unified, false)
  assert.equal(r.derivable, false)
  assert.equal(r.deepest.length, 2)
  assert.equal(r.pseudoDual, false)
  assert.match(r.why, /真双核/)
})

test('单链：动作→心理，心理就是最深核心，不是伪双线', () => {
  const r = classifyCore([
    { id: 'act', name: '动作', derivedFrom: [] },
    { id: 'psy', name: '心理', derivedFrom: ['act'], clues: ['他握紧又松开的手'] },
  ])
  assert.equal(r.status, '定')
  assert.equal(r.kind, 'single')
  assert.equal(r.core.id, 'psy')
  assert.equal(r.unified, true)
  assert.equal(r.derivable, true)
  assert.equal(r.pseudoDual, false)
})

test('只有明线：没有更深暗线，不硬定核心', () => {
  const r = classifyCore([{ id: 'act-a', name: '主角动作' }, { id: 'act-b', name: '同桌动作' }])
  assert.equal(r.status, '未测')
  assert.equal(r.kind, 'unmeasured')
  assert.equal(r.core, null)
  assert.match(r.why, /只有明线/)
})

test('推导链断了/成环：报未测，不把不完整链当核心', () => {
  const broken = classifyCore([{ id: 'psy', name: '心理', derivedFrom: ['missing'] }])
  assert.equal(broken.status, '未测')
  assert.ok(broken.issues.some((x) => x.includes('不存在的线')))

  const cycle = classifyCore([
    { id: 'a', name: 'A', derivedFrom: ['b'] },
    { id: 'b', name: 'B', derivedFrom: ['a'] },
  ])
  assert.equal(cycle.status, '未测')
  assert.ok(cycle.issues.some((x) => x.includes('成环')))
})

test('单核心但缺线索：读者推不出唯一核心，仍报问题', () => {
  const r = classifyCore([
    { id: 'act', name: '动作', derivedFrom: [] },
    { id: 'psy', name: '心理', derivedFrom: ['act'] },
  ])
  assert.equal(r.status, '问题')
  assert.equal(r.kind, 'single')
  assert.equal(r.unified, true)
  assert.equal(r.derivable, false)
  assert.deepEqual(r.clueGaps, ['psy'])
  assert.match(r.why, /缺线索/)
  assert.match(r.next, /补每层推导的线索/)
})

test('判据文案明确“更深=多一次推导，不是埋得深”', () => {
  assert.match(CORE_DEPTH_CRITERIA.core, /多一次推导/)
  assert.match(CORE_DEPTH_CRITERIA.core, /不是埋得深/)
  assert.match(CORE_DEPTH_CRITERIA.unique, /唯一核心/)
  assert.match(CORE_DEPTH_CRITERIA.clues, /线索/)
})
