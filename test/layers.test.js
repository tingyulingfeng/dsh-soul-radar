import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  FOUR_LEVELS, LAYERS, ANCHORS, oldToNew, oldTerm, layerName,
} from '../lib/layers.js'
import { locateFor } from '../lib/pipeline.js'

test('四层顺序：全文 → 单元故事 → 单元剧情 → 段落群', () => {
  assert.deepEqual(FOUR_LEVELS, ['全文', '单元故事', '单元剧情', '段落群'])
})

test('十层名字；L5~L8 是核验，不再叫找节点/剧情段/故事', () => {
  assert.equal(LAYERS.length, 10)
  assert.deepEqual(LAYERS.map((l) => l.no), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.equal(layerName(5), '节点核验')
  assert.equal(layerName(6), '段落群核验')
  assert.equal(layerName(7), '单元剧情核验')
  assert.equal(layerName(8), '单元故事核验（含全文闭合）')
  assert.doesNotMatch(LAYERS.map((l) => l.name).join('|'), /找节点|剧情段|\b故事\b/)
})

test('旧名映射：剧情段=单元剧情、完整故事=全文、全局=全文', () => {
  assert.equal(oldToNew('剧情段'), '单元剧情')
  assert.equal(oldToNew('完整故事'), '全文')
  assert.equal(oldToNew('故事（P8）'), '全文')
  assert.equal(oldToNew('全局'), '全文')
  assert.equal(oldToNew('总核心'), '全文核心')
})

test('意象群是切法，映射到段落群，不是独立对象', () => {
  const term = oldTerm('意象群')
  assert.ok(term)
  assert.equal(term.next, '段落群（的切法）')
  assert.match(term.note, /切法|依据/)
  assert.equal(oldToNew('imageGroup'), '段落群')
  assert.equal(oldToNew('段落群'), '段落群')
})

test('位置锚点七级：chapter/group/unitPlot/unitStory/whole/core/node', () => {
  assert.deepEqual(ANCHORS, ['chapter', 'group', 'unitPlot', 'unitStory', 'whole', 'core', 'node'])
})

test('locateFor 新旧锚点并存；旧 arc/story 仍可读', () => {
  const positions = {
    groups: [{ id: 'g1', from: 1, to: 5 }],
    arcs: [{ id: 'a1', from: 1, to: 10 }],
    stories: [{ id: 's1', from: 1, to: 20 }],
    nodes: [{ id: 'n1', para: 3 }],
    chapters: [{ id: 'ch1', from: 1, to: 8 }],
    unitPlots: [{ id: 'u1', from: 1, to: 12 }],
    unitStories: [{ id: 'us1', from: 1, to: 20 }],
    cores: [{ id: 'pc1', paras: [1, 5] }],
    whole: { id: 'whole' },
  }
  const a = locateFor(3, positions)
  assert.equal(a.group, 'g1')
  assert.equal(a.chapter, 'ch1')
  assert.equal(a.unitPlot, 'u1')
  assert.equal(a.unitStory, 'us1')
  assert.equal(a.whole, 'whole')
  assert.equal(a.core, 'pc1')
  assert.equal(a.node, 'n1')
  // 旧字段
  assert.equal(a.arc, 'a1')
  assert.equal(a.story, 's1')
})

test('locateFor 没有新结构时退回旧结构：unitPlot=arc、unitStory=null', () => {
  const positions = {
    groups: [{ id: 'g1', from: 1, to: 5 }],
    arcs: [{ id: 'a1', from: 1, to: 10 }],
    stories: [{ id: 's1', from: 1, to: 20 }],
    nodes: [],
  }
  const a = locateFor(2, positions)
  assert.equal(a.unitPlot, 'a1')
  assert.equal(a.unitStory, null)
  assert.equal(a.whole, 'whole')
  assert.equal(a.core, null)
})
