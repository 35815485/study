<template>
  <div class="container">
    <div class="flex justify-between items-center">
      <div>
        <button class="btn btn-ghost btn-sm mb-8" @click="$router.push(backPath)">← 返回列表</button>
        <h1>{{ group?.name || '加载中...' }}</h1>
        <p class="text-light">{{ group?.description }}</p>
      </div>
    </div>

    <!-- 玩法入口（按分类显示）+ 内容维护（管理员） -->
    <div class="card mt-16 flex gap-8 flex-wrap">
      <button v-for="m in modeRows" :key="m.key" class="btn btn-primary" @click="startGame(m.key)">
        {{ m.label }}
      </button>
      <button v-if="isAdmin && modeRows.length" class="btn btn-ghost" @click="openStartPage">⚙️ 起始页</button>
      <button v-if="isAdmin" class="btn btn-ghost" @click="exportGroup">💾 导出本组</button>
      <button v-if="isAdmin" class="btn btn-ghost" @click="toggleAddForm">+ 单个添加</button>
      <button v-if="isAdmin" class="btn btn-ghost" @click="showImport = true">📥 批量导入</button>
      <button v-if="isAdmin" class="btn btn-ghost" @click="importFromSyllabus">📥 从大纲导入</button>
    </div>

    <!-- 手动添加表单 -->
    <div class="card mt-16" v-if="showAdd">
      <h3>添加单个{{ termWord }}</h3>
      <div class="add-form mt-16">
        <input v-model="newWord.word" class="input" :placeholder="termWord + ' (如 acceleration)'">
        <input v-model="newWord.englishDef" class="input" placeholder="英文解释">
        <input v-model="newWord.chineseDef" class="input" placeholder="中文解释">
        <button class="btn btn-primary" @click="addWord">添加</button>
      </div>
    </div>

    <!-- 词汇列表 -->
    <h2 class="mt-24">{{ listLabel }} ({{ words.length }})</h2>
    <div class="words-list mt-16">
      <div v-for="w in words" :key="w.id" class="card word-item">
        <div class="word-main">
          <div class="word-top">
            <div class="word-name">{{ w.word }}</div>
            <span v-if="w.is_syllabus" class="badge-syllabus">📌 大纲</span>
            <span v-if="w.code" class="badge-code">{{ w.code }}</span>
            <span v-if="w.theme" class="badge-theme">{{ w.theme }}</span>
            <span v-if="w.tier" class="badge-tier">{{ w.tier === 'extended' ? 'Extended' : 'Core' }}</span>
            <span v-if="phoneOf(w)" class="word-phone">{{ phoneOf(w) }}</span>
            <button class="speak-btn" @click.stop="speak(w.word)" title="朗读">🔊</button>
            <span v-if="w.mastered" class="badge-mastered">已掌握</span>
            <span v-if="w.wrong_count > 0" class="badge-wrong">答错 {{ w.wrong_count }} 次</span>
            <span v-else-if="w.level > 0" class="level-badge"
              :style="{ background: levelColors[Math.min(w.level, 8)] }">
              L{{ w.level }}
            </span>
          </div>
          <div class="word-def">{{ w.english_def }}</div>
          <div v-if="w.chinese_def" class="word-def cn">{{ w.chinese_def }}</div>
          <div class="word-stats text-light">
            答对 {{ w.correct_count || 0 }}
            <span v-if="w.next_review"> · 下次复习: {{ formatTime(w.next_review) }}</span>
          </div>
        </div>
        <div class="word-actions" v-if="isAdmin">
          <button class="btn btn-ghost btn-sm" @click="openEdit(w)">✏️ 编辑</button>
          <button class="btn btn-error btn-sm" @click="deleteWord(w.id)">删除</button>
        </div>
      </div>
    </div>

    <!-- 编辑单词弹窗 -->
    <div class="modal" v-if="showEdit" @click.self="showEdit = false">
      <div class="modal-content card">
        <h2>✏️ 编辑{{ termWord }}</h2>
        <div class="add-form mt-16">
          <label class="edit-label">{{ termWord }}</label>
          <input v-model="editForm.word" class="input" :placeholder="termWord">
          <label class="edit-label">英文释义</label>
          <input v-model="editForm.englishDef" class="input" placeholder="英文释义">
          <label class="edit-label">中文释义</label>
          <input v-model="editForm.chineseDef" class="input" placeholder="中文释义（可留空）">
        </div>
        <p v-if="editHint" class="text-error mt-8">{{ editHint }}</p>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="showEdit = false">取消</button>
          <button class="btn btn-primary flex-1" @click="saveEdit">保存</button>
        </div>
      </div>
    </div>

    <!-- 各模式起始页（仅管理员） -->
    <div class="modal" v-if="showStartPage" @click.self="showStartPage = false">
      <div class="modal-content card">
        <h2>⚙️ 各模式起始页</h2>
        <p class="text-light mt-8">
          每页 {{ PAGE_SIZE }} 个条目（按添加顺序）。学生进入游戏时默认仍从自己的上次位置继续，
          看到提示后点「从该页开始」才会采用这里的设置。
        </p>
        <div class="mt-16">
          <div v-for="m in modeRows" :key="m.key" class="start-row">
            <span class="start-label">{{ m.label }}</span>
            <input v-model.number="startPages[m.key]" type="number" min="1" :max="totalPages"
              class="input start-input">
            <span class="text-light">第 {{ startPages[m.key] || 1 }} 页 · 第 {{ pageRange(startPages[m.key]) }} 个词</span>
          </div>
        </div>
        <p class="text-light mt-8">本组共 {{ words.length }} 个词，最多 {{ totalPages }} 页。</p>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="showStartPage = false">取消</button>
          <button class="btn btn-primary flex-1" @click="saveStartPages">保存</button>
        </div>
      </div>
    </div>

    <!-- 批量导入弹窗 -->
    <div class="modal" v-if="showImport" @click.self="showImport = false">
      <div class="modal-content card">
        <h2>📥 批量导入{{ termWord }}</h2>
        <p class="text-light mt-8">格式：<code>{{ termWord }}@英文解释&lt;br&gt;中文解释</code>，每行一个</p>

        <!-- 直接选择 txt 文件 -->
        <div class="file-row mt-16">
          <input ref="txtInput" type="file" accept=".txt,text/plain" style="display:none" @change="onPickTxt">
          <button class="btn btn-ghost btn-sm" @click="txtInput.click()">📄 选择 txt 文件</button>
          <span v-if="pickedFileName" class="file-hint">
            {{ pickedFileName }} · 已读取 {{ importLineCount }} 行
          </span>
          <span v-else class="file-hint">支持 UTF-8 / GBK 编码</span>
        </div>

        <textarea v-model="importText" class="input mt-16" rows="10"
          placeholder="acceleration@Rate of change of velocity<br>加速度：速度的变化率&#10;accuracy@How close a measurement is<br>准确度..."></textarea>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="showImport = false">取消</button>
          <button class="btn btn-primary flex-1" @click="doImport">导入</button>
        </div>
        <div v-if="importResult" class="mt-16 text-center">
          <span class="text-success">✅ 成功导入 {{ importResult.success }} 个</span>
          <span v-if="importResult.skipped > 0" class="text-light ml-8">⏭️ 跳过重复 {{ importResult.skipped }} 个</span>
          <span v-if="importResult.failed > 0" class="text-error ml-8">❌ 失败 {{ importResult.failed }} 个</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'
import { speak as playSpeak, preloadVoices, getAccent } from '../speech.js'
import { isAdmin } from '../session.js'
import { CATEGORY_MODES, MODE_META, categoryName, getSubjects } from '../subjects.js'

const route = useRoute()
const router = useRouter()
const groupId = route.params.id

const group = ref(null)
const words = ref([])
const showImport = ref(false)
const showAdd = ref(false)
const importText = ref('')
const importResult = ref(null)
const txtInput = ref(null)
const pickedFileName = ref('')

// 统计有效行数（用于预览）
const importLineCount = computed(() =>
  importText.value.split(/\r?\n/).filter(l => l.trim()).length
)

// 读取 txt 文件：优先 UTF-8，出现乱码再按 GBK 重试
async function onPickTxt(e) {
  const file = e.target.files && e.target.files[0]
  if (!file) return
  try {
    const buf = await file.arrayBuffer()
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
    if (text.includes('\uFFFD')) {
      try { text = new TextDecoder('gbk').decode(buf) } catch (err) { /* 保留 UTF-8 结果 */ }
    }
    importText.value = text.replace(/^\uFEFF/, '')  // 去掉 BOM
    pickedFileName.value = file.name
    importResult.value = null
  } catch (err) {
    alert('读取文件失败: ' + (err.message || err))
  } finally {
    e.target.value = ''  // 允许重复选择同一个文件
  }
}
const newWord = ref({ word: '', englishDef: '', chineseDef: '' })

// ===== 分类与玩法（由分组所属分类决定）=====
const category = computed(() => (group.value && group.value.category) || 'vocab')
const modeRows = computed(() =>
  (CATEGORY_MODES[category.value] || []).map(key => ({
    key,
    label: `${MODE_META[key].icon} ${MODE_META[key].name}`
  }))
)
const listLabel = computed(() => `${categoryName(category.value)}列表`)
// 知识点分类下把「单词」改称「术语」，语义更贴合
const isTerm = computed(() => category.value === 'knowledge')
const termWord = computed(() => (isTerm.value ? '术语' : '单词'))
const backPath = computed(() => {
  const g = group.value
  return g ? `/s/${g.stage || 'igcse'}/${g.subject || 'english'}/${g.category || 'vocab'}` : '/'
})

// ===== 各模式起始页（管理员设置，全组共享）=====
const PAGE_SIZE = 20
const showStartPage = ref(false)
const startPages = ref({})
const totalPages = computed(() => Math.max(1, Math.ceil(words.value.length / PAGE_SIZE)))

function pageRange(p) {
  const page = Math.min(Math.max(1, Number(p) || 1), totalPages.value)
  const start = (page - 1) * PAGE_SIZE + 1
  const end = Math.min(page * PAGE_SIZE, words.value.length)
  return `${start}~${end}`
}

async function openStartPage() {
  try {
    const cfg = await api.getModeConfig(groupId)
    const next = {}
    for (const m of modeRows.value) next[m.key] = Number(cfg[m.key]) || 1
    startPages.value = next
    showStartPage.value = true
  } catch (e) {
    alert(e.message)
  }
}

async function saveStartPages() {
  try {
    for (const m of modeRows.value) {
      const p = Math.min(Math.max(1, Number(startPages.value[m.key]) || 1), totalPages.value)
      await api.saveModeConfig(groupId, m.key, p)
      startPages.value[m.key] = p
    }
    showStartPage.value = false
    alert('起始页已保存；学生进入游戏后点「从该页开始」生效。')
  } catch (e) {
    alert('保存失败: ' + e.message)
  }
}

const levelColors = [
  '#94a3b8', '#ef4444', '#f97316', '#f59e0b', '#84cc16',
  '#22c55e', '#10b981', '#14b8a6', '#6366f1'
]

const accent = ref(getAccent())

// 按顶部英/美开关显示对应音标
function phoneOf(w) {
  const raw = accent.value === 'uk' ? w.uk_phone : w.us_phone
  return raw ? `/${raw}/` : ''
}

onMounted(async () => { preloadVoices(); await loadData() })

async function loadData() {
  try {
    const allGroups = await api.getGroups()
    group.value = allGroups.find(g => g.id == groupId)
    words.value = await api.getWords(groupId)
  } catch (e) {
    alert(e.message)
    router.push('/')
  }
}

function startGame(mode) {
  router.push(`/play/${mode}/${groupId}`)
}

function toggleAddForm() {
  showAdd.value = !showAdd.value
}

async function addWord() {
  if (!newWord.value.word) return
  try {
    await api.createWord(groupId, {
      word: newWord.value.word,
      englishDef: newWord.value.englishDef,
      chineseDef: newWord.value.chineseDef,
      kind: category.value
    })
    newWord.value = { word: '', englishDef: '', chineseDef: '' }
    await loadData()
  } catch (e) {
    alert(e.message)
  }
}

async function deleteWord(id) {
  if (!confirm(`确定删除这个${termWord.value}？`)) return
  await api.deleteWord(id)
  await loadData()
}

// ========== 编辑单个单词 ==========
const showEdit = ref(false)
const editHint = ref('')
const editForm = ref({ id: null, word: '', englishDef: '', chineseDef: '' })

function openEdit(w) {
  editForm.value = {
    id: w.id,
    word: w.word || '',
    englishDef: w.english_def || '',
    chineseDef: w.chinese_def || ''
  }
  editHint.value = ''
  showEdit.value = true
}

async function saveEdit() {
  const f = editForm.value
  if (!f.word.trim()) { editHint.value = `${termWord.value}不能为空`; return }
  try {
    await api.updateWord(f.id, {
      word: f.word.trim(), englishDef: f.englishDef, chineseDef: f.chineseDef,
      kind: category.value
    })
    showEdit.value = false
    await loadData()
  } catch (e) {
    editHint.value = e.message
  }
}

async function doImport() {
  try {
    importResult.value = null
    const result = await api.importWords(groupId, importText.value, category.value)
    importResult.value = result
    await loadData()
  } catch (e) {
    alert(e.message)
  }
}

// 从 Cambridge 大纲自动导入（依据学科 syllabus_code，自动建组写数据）
async function importFromSyllabus() {
  const code = group.value && group.value.subject
  const stage = group.value && group.value.stage
  if (!confirm('从 Cambridge 大纲自动导入该学科的知识点 + 大纲词汇？依据学科代码（如 0580）自动建组，重复项跳过。')) return
  try {
    // 加载该学科的大纲 JSON（public/syllabus/<code>.json，文件名=学科代码）
    const subj = getSubjects().find(s => s.stage_key === stage && s.key === code)
    const scode = subj && subj.syllabus_code
    if (!scode) { alert('该学科未配置学科代码，请先在后台「⚙️ 配置」里填写（如 0580）'); return }
    const resp = await fetch(`${import.meta.env.BASE_URL}syllabus/${scode}.json`)
    if (!resp.ok) { alert(`未找到 ${scode} 的大纲数据文件`); return }
    const data = await resp.json()

    // 知识点 items：term=编号+标题，english_def=学习目标英文，chinese_def=中文
    const kItems = (data.items || []).map(it => ({
      term: `${it.code} ${it.title}`,
      english_def: it.content_en,
      chinese_def: it.content_cn,
      code: it.code, theme: it.theme, tier: it.tier
    }))
    // 大纲词汇 items：term=术语，english_def=英文，chinese_def=中文
    const vItems = (data.terms || []).map(t => ({
      term: t.term, english_def: t.term, chinese_def: t.definition_cn
    }))

    const kRes = await api.importSyllabus({ stage_key: stage, subject_key: code, items: kItems, category: 'knowledge' })
    const vRes = await api.importSyllabus({ stage_key: stage, subject_key: code, items: vItems, category: 'vocab' })
    alert(`✅ 大纲导入完成：\n知识点新增 ${kRes.inserted} 条，跳过重复 ${kRes.skipped} 条\n大纲词汇新增 ${vRes.inserted} 条，跳过重复 ${vRes.skipped} 条`)
    await loadData()
  } catch (e) {
    alert(e.message)
  }
}

// 单分组备份（含该组的学习进度与起始页设置）
async function exportGroup() {
  try {
    const data = await api.exportData('group', groupId)
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const d = new Date()
    a.href = url
    a.download = `group-${groupId}-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`
    a.click()
    URL.revokeObjectURL(url)
    alert('✅ 本组备份已下载')
  } catch (e) {
    alert('导出失败: ' + e.message)
  }
}

async function speak(text) {
  try { await playSpeak(text) } catch (e) { alert('语音播放失败: ' + e.message) }
}

function formatTime(isoStr) {
  if (!isoStr) return ''
  const d = new Date(isoStr)
  const now = new Date()
  const diff = d - now
  if (diff < 0) return '已到期'
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return mins + ' 分钟后'
  const hours = Math.floor(mins / 60)
  if (hours < 24) return hours + ' 小时后'
  const days = Math.floor(hours / 24)
  return days + ' 天后'
}
</script>

<style scoped>
.add-form { display: flex; flex-direction: column; gap: 10px; }
.words-list { display: flex; flex-direction: column; gap: 12px; }
.word-item { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.word-main { flex: 1; }
.word-top { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; flex-wrap: wrap; }
.word-name { font-size: 1.25rem; font-weight: 700; color: var(--primary); }
.word-phone { color: var(--text-light); font-size: 0.95rem; font-family: 'Segoe UI', 'Lucida Sans Unicode', sans-serif; }
.file-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.file-hint { color: var(--text-light); font-size: 0.88rem; }
.speak-btn { font-size: 1.2rem; padding: 2px 6px; }
.speak-btn:hover { transform: scale(1.1); }
.badge-mastered {
  background: var(--success); color: white;
  font-size: 0.7rem; padding: 2px 8px; border-radius: 10px; font-weight: 600;
}
.badge-wrong {
  background: #fef2f2; color: #dc2626;
  border: 1px solid #fecaca;
  font-size: 0.75rem; padding: 2px 8px; border-radius: 10px; font-weight: 700;
}
.badge-syllabus {
  background: #fff7ed; color: #ea580c;
  border: 1px solid #fed7aa;
  font-size: 0.72rem; padding: 2px 8px; border-radius: 10px; font-weight: 700;
}
.badge-code {
  background: #eef2ff; color: #4f46e5;
  border: 1px solid #c7d2fe;
  font-size: 0.72rem; padding: 2px 8px; border-radius: 10px; font-weight: 700;
}
.badge-theme {
  background: #f0fdf4; color: #16a34a;
  border: 1px solid #bbf7d0;
  font-size: 0.72rem; padding: 2px 8px; border-radius: 10px; font-weight: 600;
}
.badge-tier {
  background: #f5f3ff; color: #7c3aed;
  border: 1px solid #ddd6fe;
  font-size: 0.72rem; padding: 2px 8px; border-radius: 10px; font-weight: 600;
}
.edit-label { font-size: 0.85rem; color: var(--text-light); font-weight: 600; }
.word-def { color: var(--text); font-size: 0.95rem; margin: 2px 0; }
.word-def.cn { color: var(--text-light); }
.word-stats { font-size: 0.8rem; margin-top: 8px; }
.word-actions { display: flex; gap: 8px; }

.modal {
  position: fixed; inset: 0;
  background: rgba(0,0,0,0.5);
  display: flex; align-items: center; justify-content: center;
  z-index: 1000;
}
.modal-content { width: 100%; max-width: 520px; max-height: 90vh; overflow-y: auto; }
.text-success { color: var(--success); font-weight: 600; }
.text-error { color: var(--error); font-weight: 600; }
code { background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-size: 0.85rem; }
.start-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.start-label { width: 110px; font-weight: 600; }
.start-input { width: 90px; }
</style>
