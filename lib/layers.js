/**
 * 0.5.15 的四层命名与旧十步名映射。
 *
 * 作者 2026-12-12 定：层级只认「全文 → 单元故事 → 单元剧情 → 段落群」。
 * 这张表是**翻译表**，不改作者原稿；以后看到旧稿/补充依据里的旧名，按新名读。
 */

/** 四层，从大到小。 */
export const FOUR_LEVELS = ['全文', '单元故事', '单元剧情', '段落群']

/** 十层（L1–L10）的新名字；报告和 JSON 以这里为准。 */
export const LAYERS = [
  { no: 1, id: 'whole', name: '全文', anchor: 'whole' },
  { no: 2, id: 'extract', name: '抽线 + 炼卡', anchor: 'core' },
  { no: 3, id: 'network', name: '线关联 + 卡组网', anchor: 'line' },
  { no: 4, id: 'cross', name: '线 × 卡（按位置）', anchor: 'para' },
  { no: 5, id: 'nodes', name: '节点核验', anchor: 'node' },
  { no: 6, id: 'groups', name: '段落群核验', anchor: 'group' },
  { no: 7, id: 'arcs', name: '单元剧情核验', anchor: 'unitPlot' },
  { no: 8, id: 'stories', name: '单元故事核验（含全文闭合）', anchor: 'unitStory' },
  { no: 9, id: 'devices', name: '手法', anchor: 'node' },
  { no: 10, id: 'text', name: '文字', anchor: 'para' },
]

/** 位置锚点七级（全文是单例；core 是离得最近的那层核心）。 */
export const ANCHORS = ['chapter', 'group', 'unitPlot', 'unitStory', 'whole', 'core', 'node']

/**
 * 旧名 → 新名。`note` 是给实现/报告看的，不是判据。
 * 关键三条：完整故事=全文、剧情段=单元剧情、意象群=段落群的切法。
 */
export const OLD_TO_NEW = [
  { old: '全局', next: '全文', note: '总核心 = 全文核心（wholeCore）' },
  { old: '总核心', next: '全文核心', note: 'wholeCore' },
  { old: '完整故事', next: '全文', note: '不再有独立的「完整故事」层' },
  { old: '故事（P8）', next: '全文', note: 'P8 是「单元故事对全文核心」的核验' },
  { old: '剧情段', next: '单元剧情', note: 'arcs → unitPlots；不是单元故事' },
  { old: '单元剧情', next: '单元剧情', note: '保持' },
  { old: '单元故事', next: '单元故事', note: '保持' },
  { old: '最小核心', next: '单元剧情核心', note: 'unitPlotCore' },
  { old: '次级核心', next: '单元故事核心', note: 'unitStoryCore' },
  { old: '段落群', next: '段落群', note: 'group' },
  { old: '意象群', next: '段落群（的切法）', note: '意象群是切法/依据，不是独立对象；结果是 groups[]' },
  { old: 'imageGroup', next: '段落群', note: '旧 JSON 别名；不再有独立 imageGroups 数组' },
]

const OLD_MAP = new Map(OLD_TO_NEW.map((r) => [r.old, r]))

/** 旧名翻译；认不出就原样返回。 */
export function oldToNew(name) {
  const hit = OLD_MAP.get(String(name ?? ''))
  return hit ? hit.next : String(name ?? '')
}

/** 旧名条目的完整信息；认不出就 null。 */
export function oldTerm(name) {
  return OLD_MAP.get(String(name ?? '')) ?? null
}

/** L1–L10 的名字；认不出返回 null。 */
export function layerName(no) {
  return LAYERS.find((l) => l.no === Number(no))?.name ?? null
}
