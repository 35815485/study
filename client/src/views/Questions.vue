<template>
  <div class="container">
    <div class="flex justify-between items-center">
      <div>
        <button class="btn btn-ghost btn-sm mb-8" @click="$router.push(backPath)">← 返回列表</button>
        <h1>{{ group?.name || '加载中...' }}</h1>
        <p class="text-light">{{ group?.description }}</p>
      </div>
      <div class="flex gap-8" v-if="isAdmin">
        <button class="btn btn-ghost btn-sm" @click="showImport = true">📥 批量导入</button>
        <button class="btn btn-primary btn-sm" @click="openCreate">+ 添加题目</button>
      </div>
    </div>

    <!-- 学生作答模式：逐题作答，立即判分看解析 -->
    <div class="card mt-16" v-if="!isAdmin">
      <p class="text-light">共 {{ questions.length }} 题 · 选完一题立即看对错与解析</p>
      <div class="mt-16" v-for="(q, i) in questions" :key="q.id">
        <div class="question-block">
          <div class="q-stem">{{ i + 1 }}. {{ q.stem }}</div>
          <div class="q-options">
            <button v-for="opt in optionsOf(q)" :key="opt.k"
              class="option-btn" :class="optionClass(q, opt.k)"
              @click="choose(q, opt.k)" :disabled="answered(q)">
              <span class="opt-letter">{{ opt.k }}</span>
              <span class="opt-text">{{ opt.v }}</span>
              <span v-if="answered(q) && opt.k === q.answer" class="opt-mark">✓</span>
              <span v-if="answered(q) && opt.k === myAnswer(q) && opt.k !== q.answer" class="opt-mark">✗</span>
            </button>
          </div>
          <div v-if="answered(q)" class="q-result" :class="isRight(q) ? 'right' : 'wrong'">
            <strong>{{ isRight(q) ? '✅ 回答正确' : '❌ 回答错误' }}</strong>
            <span class="text-light">正确答案：{{ q.answer }}</span>
            <p v-if="q.explain" class="q-explain">💡 {{ q.explain }}</p>
          </div>
        </div>
      </div>
      <p v-if="questions.length === 0" class="text-light mt-24 text-center">这个题库还没有题目。</p>
    </div>

    <!-- 管理员模式：题目列表 + 增删改 -->
    <template v-else>
      <h2 class="mt-24">题目 ({{ questions.length }})</h2>
      <div class="words-list mt-16">
        <div v-for="(q, i) in questions" :key="q.id" class="card word-item">
          <div class="word-main">
            <div class="word-top">
              <div class="word-name">{{ i + 1 }}. {{ q.stem }}</div>
              <span class="badge-mastered">答案 {{ q.answer }}</span>
            </div>
            <div class="word-def">A. {{ q.option_a }}</div>
            <div class="word-def">B. {{ q.option_b }}</div>
            <div v-if="q.option_c" class="word-def">C. {{ q.option_c }}</div>
            <div v-if="q.option_d" class="word-def">D. {{ q.option_d }}</div>
            <div v-if="q.explain" class="word-def cn">💡 {{ q.explain }}</div>
          </div>
          <div class="word-actions">
            <button class="btn btn-ghost btn-sm" @click="openEdit(q)">✏️ 编辑</button>
            <button class="btn btn-error btn-sm" @click="deleteQuestion(q.id)">删除</button>
          </div>
        </div>
      </div>
      <p v-if="questions.length === 0" class="text-light mt-24 text-center">
        还没有题目，点右上角「添加题目」创建。
      </p>
    </template>

    <!-- 添加/编辑题目弹窗 -->
    <div class="modal" v-if="showForm" @click.self="showForm = false">
      <div class="modal-content card">
        <h2>{{ editing ? '✏️ 编辑题目' : '+ 添加题目' }}</h2>
        <div class="field mt-16">
          <label>题干</label>
          <textarea v-model="form.stem" class="input" rows="2" placeholder="例如：牛顿第二定律的公式是？"></textarea>
        </div>
        <div class="field">
          <label>选项 A</label>
          <input v-model="form.option_a" class="input" placeholder="选项 A 内容">
        </div>
        <div class="field">
          <label>选项 B</label>
          <input v-model="form.option_b" class="input" placeholder="选项 B 内容">
        </div>
        <div class="field">
          <label>选项 C（可选）</label>
          <input v-model="form.option_c" class="input" placeholder="留空则只有 A/B">
        </div>
        <div class="field">
          <label>选项 D（可选，需先填 C）</label>
          <input v-model="form.option_d" class="input" placeholder="留空则只有 A/B/C">
        </div>
        <div class="field">
          <label>正确答案</label>
          <select v-model="form.answer" class="input">
            <option value="A">A</option>
            <option value="B">B</option>
            <option value="C">C</option>
            <option value="D">D</option>
          </select>
        </div>
        <div class="field">
          <label>答案解析（可选）</label>
          <textarea v-model="form.explain" class="input" rows="2" placeholder="做完后展示给孩子"></textarea>
        </div>
        <p v-if="formError" class="text-error mt-8">{{ formError }}</p>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="showForm = false">取消</button>
          <button class="btn btn-primary flex-1" @click="saveQuestion">保存</button>
        </div>
      </div>
    </div>

    <!-- 批量导入弹窗 -->
    <div class="modal" v-if="showImport" @click.self="showImport = false">
      <div class="modal-content card">
        <h2>📥 批量导入题目</h2>
        <p class="text-light mt-8">格式：<code>题干|选项A|选项B|选项C|选项D|答案|解析</code>，每行一题</p>
        <p class="text-light mt-8">选项 C/D 可留空（需保留中间分隔符）；答案填 A/B/C/D；解析可留空。</p>

        <div class="file-row mt-16">
          <input ref="txtInput" type="file" accept=".txt,.csv,text/plain" style="display:none" @change="onPickTxt">
          <button class="btn btn-ghost btn-sm" @click="txtInput.click()">📄 选择 txt / csv 文件</button>
          <span v-if="pickedFileName" class="file-hint">{{ pickedFileName }} · 已读取 {{ importLineCount }} 行</span>
          <span v-else class="file-hint">支持 UTF-8 / GBK 编码</span>
        </div>

        <textarea v-model="importText" class="input mt-16" rows="10"
          placeholder="牛顿第二定律的公式是？|F=ma|F=mg|F=mv|F=ma²|A|F=ma 是牛顿第二定律&#10;水的化学式是？|H2O|CO2|O2|NaCl|A|水分子由两个氢原子和一个氧原子构成"></textarea>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="showImport = false">取消</button>
          <button class="btn btn-primary flex-1" @click="doImport">导入</button>
        </div>
        <div v-if="importResult" class="mt-16 text-center">
          <span class="text-success">✅ 成功导入 {{ importResult.success }} 题</span>
          <span v-if="importResult.skipped > 0" class="text-light ml-8">⏭️ 跳过重复 {{ importResult.skipped }} 题</span>
          <span v-if="importResult.failed > 0" class="text-error ml-8">❌ 失败 {{ importResult.failed }} 题</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { api } from '../api.js'
import { isAdmin } from '../session.js'

const route = useRoute()
const groupId = computed(() => route.params.id)
const group = ref(null)
const questions = ref([])
const showForm = ref(false)
const editing = ref(null)
const form = ref({})
const formError = ref('')
const myAnswers = ref({}) // {question_id: 'A'}

// 批量导入
const showImport = ref(false)
const importText = ref('')
const importResult = ref(null)
const txtInput = ref(null)
const pickedFileName = ref('')

const importLineCount = computed(() =>
  importText.value.split(/\r?\n/).filter(l => l.trim()).length
)

// 读取 txt/csv 文件：优先 UTF-8，出现乱码再按 GBK 重试
async function onPickTxt(e) {
  const file = e.target.files && e.target.files[0]
  if (!file) return
  try {
    const buf = await file.arrayBuffer()
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
    if (text.includes('\uFFFD')) {
      try { text = new TextDecoder('gbk').decode(buf) } catch (err) { /* 保留 UTF-8 结果 */ }
    }
    importText.value = text.replace(/^\uFEFF/, '')
    pickedFileName.value = file.name
    importResult.value = null
  } catch (err) {
    alert('读取文件失败: ' + (err.message || err))
  } finally {
    e.target.value = ''
  }
}

async function doImport() {
  try {
    importResult.value = null
    const result = await api.importQuestions(groupId.value, importText.value)
    importResult.value = result
    await load()
  } catch (e) {
    alert(e.message)
  }
}

const backPath = computed(() => {
  const s = route.query.stage || 'igcse'
  const sub = route.query.subject || 'igcse'
  return `/s/${s}/${sub}/question`
})

const LETTERS = ['A', 'B', 'C', 'D']

function optionsOf(q) {
  const opts = []
  if (q.option_a) opts.push({ k: 'A', v: q.option_a })
  if (q.option_b) opts.push({ k: 'B', v: q.option_b })
  if (q.option_c) opts.push({ k: 'C', v: q.option_c })
  if (q.option_d) opts.push({ k: 'D', v: q.option_d })
  return opts
}

function answered(q) { return myAnswers.value[q.id] != null }
function myAnswer(q) { return myAnswers.value[q.id] }
function isRight(q) { return myAnswer(q) === q.answer }

function optionClass(q, k) {
  if (!answered(q)) return ''
  if (k === q.answer) return 'correct'
  if (k === myAnswer(q)) return 'wrong'
  return 'dim'
}

async function choose(q, k) {
  if (answered(q)) return
  myAnswers.value[q.id] = k
}

async function load() {
  questions.value = await api.getQuestions(groupId.value)
}

async function loadGroup() {
  try {
    const gs = await api.getGroups()
    group.value = gs.find(g => String(g.id) === String(groupId.value)) || { name: '题库' }
  } catch (e) { group.value = { name: '题库' } }
}

function openCreate() {
  editing.value = null
  form.value = { stem: '', option_a: '', option_b: '', option_c: '', option_d: '', answer: 'A', explain: '' }
  formError.value = ''
  showForm.value = true
}

function openEdit(q) {
  editing.value = q
  form.value = { stem: q.stem, option_a: q.option_a, option_b: q.option_b, option_c: q.option_c || '', option_d: q.option_d || '', answer: q.answer, explain: q.explain || '' }
  formError.value = ''
  showForm.value = true
}

async function saveQuestion() {
  const f = form.value
  if (!f.stem.trim()) { formError.value = '题干不能为空'; return }
  if (!f.option_a.trim() || !f.option_b.trim()) { formError.value = '选项 A、B 不能为空'; return }
  if (f.option_d.trim() && !f.option_c.trim()) { formError.value = '填写选项 D 需先填选项 C'; return }
  const data = {
    stem: f.stem.trim(),
    option_a: f.option_a.trim(),
    option_b: f.option_b.trim(),
    option_c: f.option_c.trim() || null,
    option_d: f.option_d.trim() || null,
    answer: f.answer,
    explain: (f.explain || '').trim()
  }
  try {
    if (editing.value) {
      await api.updateQuestion(editing.value.id, data)
    } else {
      await api.createQuestion(groupId.value, data)
    }
    showForm.value = false
    await load()
  } catch (e) { formError.value = e.message }
}

async function deleteQuestion(id) {
  if (!confirm('确定删除这道题？')) return
  await api.deleteQuestion(id)
  await load()
}

onMounted(async () => {
  await loadGroup()
  await load()
})
</script>

<style scoped>
.question-block {
  padding: 12px 0;
  border-bottom: 1px solid var(--border, #eee);
}
.q-stem { font-weight: 600; margin-bottom: 8px; }
.q-options { display: flex; flex-direction: column; gap: 8px; }
.option-btn {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 12px; border: 1px solid var(--border, #ddd);
  border-radius: 8px; background: var(--card-bg, #fff);
  cursor: pointer; text-align: left; width: 100%;
}
.option-btn:disabled { cursor: default; }
.option-btn.correct { border-color: #16a34a; background: #dcfce7; }
.option-btn.wrong { border-color: #dc2626; background: #fee2e2; }
.option-btn.dim { opacity: .5; }
.opt-letter { font-weight: 700; min-width: 20px; }
.opt-mark { margin-left: auto; font-weight: 700; }
.q-result { margin-top: 8px; padding: 8px 12px; border-radius: 8px; }
.q-result.right { background: #dcfce7; }
.q-result.wrong { background: #fee2e2; }
.q-explain { margin-top: 4px; }
</style>
