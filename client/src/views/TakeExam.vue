<template>
  <div class="container">
    <div class="flex justify-between items-center">
      <div>
        <button class="btn btn-ghost btn-sm mb-8" @click="$router.push(backPath)">← 返回列表</button>
        <h1>{{ group?.name || '加载中...' }}</h1>
        <p class="text-light">{{ group?.description }}</p>
      </div>
      <button v-if="isAdmin" class="btn btn-primary btn-sm" @click="openCreate">+ 新建试卷</button>
    </div>

    <!-- 试卷列表 -->
    <h2 class="mt-24">试卷 ({{ exams.length }})</h2>
    <div class="groups-list mt-16">
      <div v-for="e in exams" :key="e.id" class="card group-item">
        <div class="group-row">
          <div class="group-info">
            <div class="group-name">{{ e.name }}</div>
            <div class="text-light mt-8">
              {{ e.question_count }} 题 · {{ e.time_limit_minutes }} 分钟
              <span v-if="e.my_best_score != null">
                · 最佳成绩 {{ e.my_best_score }}/{{ e.my_best_total }}
                <span v-if="e.my_best_at">（{{ formatTime(e.my_best_at) }}）</span>
              </span>
            </div>
          </div>
          <div class="group-actions">
            <button class="btn btn-primary btn-sm" @click="startExam(e)">开始考试 →</button>
            <template v-if="isAdmin">
              <button class="btn btn-ghost btn-sm" @click="openEdit(e)">编辑</button>
              <button class="btn btn-error btn-sm" @click="deleteExam(e.id)">删除</button>
            </template>
          </div>
        </div>
      </div>
      <p v-if="exams.length === 0" class="text-light mt-24 text-center">
        {{ isAdmin ? '还没有试卷，点右上角「新建试卷」。' : '管理员还没有发布试卷。' }}
      </p>
    </div>

    <!-- 新建/编辑试卷弹窗 -->
    <div class="modal" v-if="showForm" @click.self="showForm = false">
      <div class="modal-content card">
        <h2>{{ editing ? '✏️ 编辑试卷' : '+ 新建试卷' }}</h2>
        <div class="field mt-16">
          <label>卷名</label>
          <input v-model="form.name" class="input" placeholder="例如：IGCSE 物理第一章测试">
        </div>
        <div class="field">
          <label>抽题数量</label>
          <input v-model.number="form.question_count" type="number" min="1" class="input" placeholder="10">
        </div>
        <div class="field">
          <label>限时（分钟）</label>
          <input v-model.number="form.time_limit_minutes" type="number" min="1" class="input" placeholder="15">
        </div>
        <p class="text-light mt-8">题目从该学科下所有「题库」分组随机抽取。</p>
        <p v-if="formError" class="text-error mt-8">{{ formError }}</p>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="showForm = false">取消</button>
          <button class="btn btn-primary flex-1" @click="saveExam">保存</button>
        </div>
      </div>
    </div>

    <!-- 考试进行中 -->
    <div class="modal exam-modal" v-if="running" @click.self="quitExam">
      <div class="modal-content card">
        <div class="flex justify-between items-center">
          <h2>{{ paper?.name }}</h2>
          <span class="timer" :class="{ danger: remain < 60 }">⏱ {{ mmss(remain) }}</span>
        </div>
        <p class="text-light mt-8">第 {{ cur + 1 }} / {{ paper?.questions?.length || 0 }} 题</p>

        <div class="q-stem mt-16" v-if="paper">{{ paper.questions[cur].stem }}</div>
        <div class="q-options mt-16" v-if="paper">
          <button v-for="opt in optionsOf(paper.questions[cur])" :key="opt.k"
            class="option-btn" :class="{ selected: answers[paper.questions[cur].id] === opt.k }"
            @click="answers[paper.questions[cur].id] = opt.k">
            <span class="opt-letter">{{ opt.k }}</span>
            <span class="opt-text">{{ opt.v }}</span>
          </button>
        </div>

        <div class="flex gap-8 mt-24">
          <button class="btn btn-ghost flex-1" :disabled="cur === 0" @click="cur--">← 上一题</button>
          <button v-if="cur < (paper?.questions?.length || 0) - 1" class="btn btn-primary flex-1" @click="cur++">下一题 →</button>
          <button v-else class="btn btn-primary flex-1" @click="submitExam">交卷</button>
        </div>
        <button class="btn btn-ghost btn-sm mt-16" @click="quitExam">退出考试</button>
      </div>
    </div>

    <!-- 成绩结果 -->
    <div class="modal" v-if="result" @click.self="result = null">
      <div class="modal-content card">
        <h2>📊 考试结果</h2>
        <p class="mt-16" style="font-size:2rem; text-align:center">
          {{ result.score }} / {{ result.total }}
          <span class="text-light" style="font-size:1.2rem">（{{ result.percent }}%）</span>
        </p>
        <div class="mt-16" v-for="(d, i) in result.detail" :key="d.question_id">
          <div class="q-stem">{{ i + 1 }}. {{ d.stem }}</div>
          <p :class="d.correct ? 'text-ok' : 'text-error'">
            {{ d.correct ? '✅ 答对' : '❌ 答错' }}
            <span class="text-light">你选 {{ d.chosen || '未答' }}，正确答案 {{ d.answer }}</span>
          </p>
          <p v-if="d.explain" class="text-light">💡 {{ d.explain }}</p>
        </div>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="result = null">关闭</button>
          <button class="btn btn-primary flex-1" @click="result = null">返回列表</button>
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
const exams = ref([])
const showForm = ref(false)
const editing = ref(null)
const form = ref({})
const formError = ref('')

// 考试状态
const running = ref(false)
const paper = ref(null)
const cur = ref(0)
const answers = ref({})
const remain = ref(0)
const result = ref(null)
let timer = null

const backPath = computed(() => {
  const s = route.query.stage || 'igcse'
  const sub = route.query.subject || 'igcse'
  return `/s/${s}/${sub}/exam`
})

function optionsOf(q) {
  const opts = []
  if (q.option_a) opts.push({ k: 'A', v: q.option_a })
  if (q.option_b) opts.push({ k: 'B', v: q.option_b })
  if (q.option_c) opts.push({ k: 'C', v: q.option_c })
  if (q.option_d) opts.push({ k: 'D', v: q.option_d })
  return opts
}

function mmss(s) {
  const m = Math.floor(s / 60), r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function formatTime(t) {
  if (!t) return ''
  const d = new Date(t)
  return d.toLocaleDateString('zh-CN')
}

async function load() {
  exams.value = await api.getExams(groupId.value)
}

async function loadGroup() {
  try {
    const gs = await api.getGroups()
    group.value = gs.find(g => String(g.id) === String(groupId.value)) || { name: '考核' }
  } catch (e) { group.value = { name: '考核' } }
}

function openCreate() {
  editing.value = null
  form.value = { name: '', question_count: 10, time_limit_minutes: 15 }
  formError.value = ''
  showForm.value = true
}

function openEdit(e) {
  editing.value = e
  form.value = { name: e.name, question_count: e.question_count, time_limit_minutes: e.time_limit_minutes }
  formError.value = ''
  showForm.value = true
}

async function saveExam() {
  const f = form.value
  if (!f.name.trim()) { formError.value = '卷名不能为空'; return }
  const data = {
    name: f.name.trim(),
    question_count: Math.max(1, Number(f.question_count) || 10),
    time_limit_minutes: Math.max(1, Number(f.time_limit_minutes) || 15)
  }
  try {
    if (editing.value) await api.updateExam(editing.value.id, data)
    else await api.createExam(groupId.value, data)
    showForm.value = false
    await load()
  } catch (e) { formError.value = e.message }
}

async function deleteExam(id) {
  if (!confirm('确定删除这份试卷？历史成绩也会一并删除。')) return
  await api.deleteExam(id)
  await load()
}

async function startExam(e) {
  try {
    const p = await api.startExam(e.id)
    paper.value = p
    answers.value = {}
    cur.value = 0
    remain.value = (p.time_limit_minutes || 15) * 60
    running.value = true
    result.value = null
    clearInterval(timer)
    timer = setInterval(() => {
      remain.value--
      if (remain.value <= 0) { clearInterval(timer); doSubmit() }
    }, 1000)
  } catch (err) {
    alert(err.message)
  }
}

function quitExam() {
  if (!confirm('退出考试？当前作答将不保存。')) return
  clearInterval(timer)
  running.value = false
  paper.value = null
}

async function doSubmit() {
  clearInterval(timer)
  try {
    const r = await api.submitExam(paper.value.exam_id, answers.value, new Date().toISOString())
    result.value = r
    running.value = false
    paper.value = null
    await load()
  } catch (err) {
    alert(err.message)
    running.value = false
  }
}

async function submitExam() {
  const total = paper.value?.questions?.length || 0
  const answeredCount = Object.keys(answers.value).length
  if (answeredCount < total && !confirm(`还有 ${total - answeredCount} 题未答，确定交卷？`)) return
  await doSubmit()
}

onMounted(async () => {
  await loadGroup()
  await load()
})
</script>

<style scoped>
.timer { font-weight: 700; font-size: 1.2rem; color: #16a34a; }
.timer.danger { color: #dc2626; }
.q-stem { font-weight: 600; font-size: 1.1rem; }
.q-options { display: flex; flex-direction: column; gap: 8px; }
.option-btn {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 12px; border: 1px solid var(--border, #ddd);
  border-radius: 8px; background: var(--card-bg, #fff);
  cursor: pointer; text-align: left; width: 100%;
}
.option-btn.selected { border-color: #2563eb; background: #dbeafe; }
.opt-letter { font-weight: 700; min-width: 20px; }
.text-ok { color: #16a34a; }
</style>
