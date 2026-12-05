// 学科与分类定义（前端唯一来源）
export const SUBJECTS = [
  { key: 'english', name: '英文', icon: '🔤' },
  { key: 'math', name: '数学', icon: '📐' },
  { key: 'physics', name: '物理', icon: '⚛️' },
  { key: 'chemistry', name: '化学', icon: '🧪' },
  { key: 'biology', name: '生物', icon: '🧬' },
  { key: 'geography', name: '地理', icon: '🌏' },
  { key: 'social', name: '社会', icon: '🏛️' },
  { key: 'igcse', name: 'IGCSE 英语', icon: '🎓' }
]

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

export function subjectName(key) {
  const s = SUBJECTS.find(x => x.key === key)
  return s ? s.name : key || '未分类'
}

export function categoryName(key) {
  const c = CATEGORIES.find(x => x.key === key)
  return c ? c.name : key || '未分类'
}

export function modesOf(category) {
  return CATEGORY_MODES[category] || []
}
