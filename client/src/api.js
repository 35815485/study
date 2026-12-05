// API 封装
const BASE = '/api';

function getToken() {
  return localStorage.getItem('token');
}

function setToken(token) {
  if (token) localStorage.setItem('token', token);
  else localStorage.removeItem('token');
}

async function request(method, path, data) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(BASE + path, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined
  });

  if (res.status === 401) {
    setToken(null);
    window.location.hash = '#/login';
    throw new Error('未登录');
  }

  const json = await res.json();
  if (!res.ok) throw new Error(json.error || '请求失败');
  return json;
}

export const api = {
  // Auth
  register: (username, password) => request('POST', '/register', { username, password }),
  login: (username, password) => request('POST', '/login', { username, password }),
  me: () => request('GET', '/me'),

  // 账号管理（管理员）
  getUsers: () => request('GET', '/users'),
  setUserRole: (id, role) => request('POST', `/users/${id}/role`, { role }),

  // 阶段与学科（后台配置，登录可读，管理员增删改）
  getStages: () => request('GET', '/stages'),
  createStage: (data) => request('POST', '/stages', data),
  updateStage: (id, data) => request('PUT', `/stages/${id}`, data),
  deleteStage: (id) => request('DELETE', `/stages/${id}`),
  getSubjects: (stage) => {
    const q = stage ? '?stage=' + encodeURIComponent(stage) : ''
    return request('GET', '/subjects' + q)
  },
  createSubject: (data) => request('POST', '/subjects', data),
  updateSubject: (id, data) => request('PUT', `/subjects/${id}`, data),
  deleteSubject: (id) => request('DELETE', `/subjects/${id}`),

  // Groups
  getGroups: (subject, category, stage) => {
    const qs = new URLSearchParams()
    if (subject) qs.set('subject', subject)
    if (category) qs.set('category', category)
    if (stage) qs.set('stage', stage)
    const q = qs.toString()
    return request('GET', '/groups' + (q ? '?' + q : ''))
  },
  createGroup: (name, description, stage, subject, category) =>
    request('POST', '/groups', { name, description, stage, subject, category }),
  deleteGroup: (id) => request('DELETE', `/groups/${id}`),
  updateGroup: (id, name, description) => request('PUT', `/groups/${id}`, { name, description }),

  // Words（词汇/知识点统一，kind 区分）
  getWords: (groupId) => request('GET', `/groups/${groupId}/words`),
  importWords: (groupId, text, kind) => request('POST', `/groups/${groupId}/words/import`, { text, kind }),
  createWord: (groupId, data) => request('POST', `/groups/${groupId}/words`, data),
  updateWord: (id, data) => request('PUT', `/words/${id}`, data),
  deleteWord: (id) => request('DELETE', `/words/${id}`),
  // 大纲自动导入（按学科 syllabus_code，自动建组）
  importSyllabus: (data) => request('POST', '/syllabus/import', data),

  // 题库（阶段 3）
  getQuestions: (groupId) => request('GET', `/groups/${groupId}/questions`),
  importQuestions: (groupId, text) => request('POST', `/groups/${groupId}/questions/import`, { text }),
  createQuestion: (groupId, data) => request('POST', `/groups/${groupId}/questions`, data),
  updateQuestion: (id, data) => request('PUT', `/questions/${id}`, data),
  deleteQuestion: (id) => request('DELETE', `/questions/${id}`),

  // 考核（阶段 4）
  getExams: (groupId) => request('GET', `/groups/${groupId}/exams`),
  createExam: (groupId, data) => request('POST', `/groups/${groupId}/exams`, data),
  updateExam: (id, data) => request('PUT', `/exams/${id}`, data),
  deleteExam: (id) => request('DELETE', `/exams/${id}`),
  startExam: (id) => request('POST', `/exams/${id}/start`),
  submitExam: (id, answers, startedAt) => request('POST', `/exams/${id}/submit`, { answers, started_at: startedAt }),
  getExamRecords: (id) => request('GET', `/exams/${id}/records`),

  // 出词顺序与续学进度
  getProgress: (groupId) => request('GET', `/groups/${groupId}/progress`),
  saveProgress: (groupId, orderMode, lastWordId) =>
    request('PUT', `/groups/${groupId}/progress`, { order_mode: orderMode, last_word_id: lastWordId }),

  // 音标
  getPhonetic: (word, force = false) =>
    request('GET', `/phonetic?word=${encodeURIComponent(word)}${force ? '&force=1' : ''}`),
  fillPhonetics: (limit = 20) => request('POST', '/phonetics/fill', { limit }),

  // Review
  getDueWords: () => request('GET', '/review/due'),
  getMistakes: () => request('GET', '/mistakes'),
  submitReview: (wordId, isCorrect) => request('POST', '/review/submit', { wordId, isCorrect }),
  resetWord: (wordId) => request('POST', `/review/reset/${wordId}`),

  // 各模式起始页
  getModeConfig: (groupId) => request('GET', `/groups/${groupId}/mode-config`),
  saveModeConfig: (groupId, mode, startPage) =>
    request('PUT', `/groups/${groupId}/mode-config`, { mode, start_page: startPage }),
  getModeProgress: (groupId) => request('GET', `/groups/${groupId}/mode-progress`),
  saveModeProgress: (groupId, mode, startPage) =>
    request('PUT', `/groups/${groupId}/mode-progress`, { mode, start_page: startPage }),

  // Stats
  getStats: () => request('GET', '/stats'),

  // Export / Import
  exportData: (scope = 'full', groupId) => {
    const qs = new URLSearchParams();
    if (scope && scope !== 'full') qs.set('scope', scope);
    if (groupId) qs.set('group_id', groupId);
    const q = qs.toString();
    return request('GET', '/export' + (q ? '?' + q : ''));
  },
  exportProgress: () => request('GET', '/export/progress'),
  previewImport: (data, mode = 'merge') => request('POST', '/import/preview', { data, mode }),
  importData: (data, mode = 'merge') => request('POST', '/import', { data, mode }),
  importProgress: (data) => request('POST', '/import/progress', { data })
};

export const auth = { getToken, setToken };
