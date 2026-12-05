// 阶段 / 学科 / 分类定义
// 阶段与学科改为后端 /api/stages、/api/subjects 驱动（管理员可在后台增删改），
// 此处仅保留：分类、玩法映射、初始兜底数据（接口未返回时用）。

import { api } from './api.js'

// 分类定义（固定 4 类）
export const CATEGORIES = [
  { key: 'vocab', name: '词汇', icon: '📖' },
  { key: 'knowledge', name: '知识点', icon: '💡' },
  { key: 'question', name: '题库', icon: '📝' },
  { key: 'exam', name: '考核', icon: '🏆' }
]

// 每个分类可用的玩法
export const CATEGORY_MODES = {
  vocab: ['flashcard', 'spelling'],
  knowledge: ['flashcard', 'choice'],
  question: [],
  exam: []
}

export const MODE_META = {
  flashcard: { icon: '🎴', name: '闪卡模式' },
  spelling: { icon: '✍️', name: '拼写挑战' },
  choice: { icon: '🎯', name: '选择闯关' }
}

// 初始兜底：接口不可用（如接口未部署）时仍能展示
export const FALLBACK_STAGES = [
  { key: 'igcse', name: 'IGCSE', icon: '🎓', sort: 1 },
  { key: 'as', name: 'A-Level AS', icon: '📗', sort: 2 },
  { key: 'a2', name: 'A-Level A2', icon: '📘', sort: 3 }
]
export const FALLBACK_SUBJECTS = [
  { stage_key: 'igcse', key: 'english', name: '英语', icon: '📖', sort: 1 },
  { stage_key: 'igcse', key: 'math', name: '数学', icon: '📐', sort: 2 },
  { stage_key: 'igcse', key: 'physics', name: '物理', icon: '⚛️', sort: 3 },
  { stage_key: 'igcse', key: 'chemistry', name: '化学', icon: '🧪', sort: 4 },
  { stage_key: 'igcse', key: 'biology', name: '生物', icon: '🧬', sort: 5 },
  { stage_key: 'igcse', key: 'geography', name: '地理', icon: '🌏', sort: 6 },
  { stage_key: 'igcse', key: 'social', name: '社会', icon: '🏛️', sort: 7 },
  { stage_key: 'as', key: 'math', name: '数学', icon: '📐', sort: 1 },
  { stage_key: 'as', key: 'physics', name: '物理', icon: '⚛️', sort: 2 },
  { stage_key: 'as', key: 'chemistry', name: '化学', icon: '🧪', sort: 3 },
  { stage_key: 'as', key: 'biology', name: '生物', icon: '🧬', sort: 4 },
  { stage_key: 'a2', key: 'further-math', name: '进阶数学', icon: '🧮', sort: 1 },
  { stage_key: 'a2', key: 'further-physics', name: '进阶物理', icon: '🔬', sort: 2 },
  { stage_key: 'a2', key: 'further-chemistry', name: '进阶化学', icon: '⚗️', sort: 3 }
]

// 运行期缓存（模块级）
let _stages = []
let _subjects = []

// 从后端加载阶段与学科（可重复调用，失败时回落兜底）
export async function loadStagesSubjects() {
  try {
    const [stages, subjects] = await Promise.all([
      api.getStages(),
      api.getSubjects()
    ])
    _stages = (stages && stages.length) ? stages : FALLBACK_STAGES
    _subjects = (subjects && subjects.length) ? subjects : FALLBACK_SUBJECTS
  } catch (e) {
    _stages = FALLBACK_STAGES
    _subjects = FALLBACK_SUBJECTS
  }
  return { stages: _stages, subjects: _subjects }
}

export function getStages() { return _stages }
export function getSubjects() { return _subjects }

// 某个阶段的学科列表（按 sort 排序）
export function subjectsOf(stageKey) {
  return _subjects
    .filter(s => s.stage_key === stageKey)
    .sort((a, b) => (a.sort || 0) - (b.sort || 0))
}

export function stageName(key) {
  const s = _stages.find(x => x.key === key)
  return s ? s.name : (key || '未分类')
}

export function subjectName(stageKey, key) {
  const s = _subjects.find(x => x.stage_key === stageKey && x.key === key)
  return s ? s.name : (key || '未分类')
}

export function categoryName(key) {
  const c = CATEGORIES.find(x => x.key === key)
  return c ? c.name : key || '未分类'
}

export function modesOf(category) {
  return CATEGORY_MODES[category] || []
}
