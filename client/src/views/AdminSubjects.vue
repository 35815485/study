<template>
  <div class="container">
    <button class="btn btn-ghost btn-sm mb-8" @click="$router.push('/')">← 返回首页</button>
    <h1>🧩 学科管理</h1>
    <p class="text-light mt-8">配置学习平台的学习阶段与学科。阶段固定三类，学科可增删改；删除有子级的内容会被拦截。</p>

    <!-- 阶段 Tab -->
    <div class="tabs mt-16">
      <button v-for="st in stages" :key="st.key"
        class="tab-btn" :class="{ active: st.key === activeStage }"
        @click="activeStage = st.key">
        {{ st.icon }} {{ st.name }}
        <span class="tab-count">{{ subjectsOf(st.key).length }}</span>
      </button>
      <button class="tab-btn add-stage" @click="openStageModal()">＋ 阶段</button>
    </div>

    <!-- 阶段操作 -->
    <div class="card mt-16 stage-bar">
      <div class="stage-info">
        <span class="stage-icon">{{ currentStage.icon }}</span>
        <strong>{{ currentStage.name }}</strong>
        <span class="text-light"> · key={{ currentStage.key }}</span>
      </div>
      <div class="stage-actions">
        <button class="btn btn-ghost btn-sm" @click="openStageModal(currentStage)">编辑</button>
        <button class="btn btn-error btn-sm" @click="removeStage(currentStage)">删除</button>
      </div>
    </div>

    <!-- 学科列表 -->
    <div class="subjects-list mt-16">
      <div v-for="s in subjectsOf(activeStage)" :key="s.id" class="card subject-item">
        <div class="subject-main">
          <span class="subject-icon">{{ s.icon }}</span>
          <div>
            <div class="subject-name">{{ s.name }} <span class="text-light">· {{ s.key }}</span></div>
            <div class="text-light mt-4">排序 {{ s.sort || 0 }} · {{ groupsOf(s.key) }} 个分组<span v-if="s.syllabus_code"> · 代码 {{ s.syllabus_code }}</span></div>
          </div>
        </div>
        <div class="subject-actions">
          <button class="btn btn-ghost btn-sm" @click="openSubjectModal(s)">编辑</button>
          <button class="btn btn-error btn-sm" @click="removeSubject(s)">删除</button>
        </div>
      </div>
      <div v-if="subjectsOf(activeStage).length === 0" class="card empty-tip">
        该阶段下暂无学科，点「＋ 学科」添加。
      </div>
    </div>

    <button class="btn btn-primary mt-16" @click="openSubjectModal()">＋ 新建学科</button>

    <!-- 阶段弹窗 -->
    <div class="modal" v-if="stageModal" @click.self="stageModal = null">
      <div class="modal-content card">
        <h2>{{ stageModal.id ? '编辑阶段' : '新建阶段' }}</h2>
        <div class="field mt-16">
          <label>key（英文，URL 用，保存后不可改）</label>
          <input v-model="stageForm.key" class="input" :disabled="!!stageModal.id" placeholder="如：igcse">
        </div>
        <div class="field">
          <label>名称</label>
          <input v-model="stageForm.name" class="input" placeholder="如：A-Level AS">
        </div>
        <div class="field">
          <label>图标（emoji）</label>
          <input v-model="stageForm.icon" class="input" placeholder="🎓">
        </div>
        <div class="field">
          <label>排序</label>
          <input v-model.number="stageForm.sort" type="number" class="input">
        </div>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="stageModal = null">取消</button>
          <button class="btn btn-primary flex-1" @click="saveStage">保存</button>
        </div>
      </div>
    </div>

    <!-- 学科弹窗 -->
    <div class="modal" v-if="subjectModal" @click.self="subjectModal = null">
      <div class="modal-content card">
        <h2>{{ subjectModal.id ? '编辑学科' : '新建学科' }}</h2>
        <p class="text-light mt-8" v-if="!subjectModal.id">归属：{{ currentStage.name }}</p>
        <div class="field mt-16">
          <label>key（英文，URL 用，阶段内唯一，保存后不可改）</label>
          <input v-model="subjectForm.key" class="input" :disabled="!!subjectModal.id" placeholder="如：math">
        </div>
        <div class="field">
          <label>名称</label>
          <input v-model="subjectForm.name" class="input" placeholder="如：物理">
        </div>
        <div class="field">
          <label>图标（emoji）</label>
          <input v-model="subjectForm.icon" class="input" placeholder="📘">
        </div>
        <div class="field">
          <label>排序</label>
          <input v-model.number="subjectForm.sort" type="number" class="input">
        </div>
        <div class="field">
          <label>学科代码（Cambridge 大纲编号，如 0580；可留空）</label>
          <input v-model="subjectForm.syllabus_code" class="input" placeholder="如：0580">
        </div>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="subjectModal = null">取消</button>
          <button class="btn btn-primary flex-1" @click="saveSubject">保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { isAdmin } from '../session.js'
import { loadStagesSubjects, getStages, getSubjects } from '../subjects.js'

const router = useRouter()
const stages = ref([])
const subjects = ref([])
const activeStage = ref('igcse')
const groups = ref([])

const stageModal = ref(null)
const subjectModal = ref(null)
const stageForm = ref({ key: '', name: '', icon: '🎓', sort: 0 })
const subjectForm = ref({ key: '', name: '', icon: '📘', sort: 0, syllabus_code: '' })

const currentStage = computed(() => stages.value.find(s => s.key === activeStage.value) || { key: 'igcse', name: 'IGCSE', icon: '🎓' })

function subjectsOf(stageKey) {
  return subjects.value
    .filter(s => s.stage_key === stageKey)
    .sort((a, b) => (a.sort || 0) - (b.sort || 0))
}
function groupsOf(subjectKey) {
  return groups.value.filter(g => g.stage === activeStage.value && g.subject === subjectKey).length
}

onMounted(async () => {
  if (!isAdmin.value) { router.push('/'); return }
  try {
    await loadStagesSubjects()
    stages.value = getStages()
    subjects.value = getSubjects()
    groups.value = await api.getGroups()
    if (stages.value.length) activeStage.value = stages.value[0].key
  } catch (e) {
    alert(e.message)
  }
})

function openStageModal(st) {
  stageModal.value = st ? { id: st.id, key: st.key } : { id: null, key: '' }
  stageForm.value = st
    ? { key: st.key, name: st.name, icon: st.icon || '🎓', sort: st.sort || 0 }
    : { key: '', name: '', icon: '🎓', sort: 0 }
}
async function saveStage() {
  if (!stageForm.value.name.trim()) return alert('请填写名称')
  try {
    if (stageModal.value?.id) {
      await api.updateStage(stageModal.value.id, stageForm.value)
    } else {
      const r = await api.createStage(stageForm.value)
      activeStage.value = r.key
    }
    await reload()
    stageModal.value = null
  } catch (e) { alert(e.message) }
}
async function removeStage(st) {
  if (!confirm(`确定删除阶段「${st.name}」？其下学科需先清空。`)) return
  try {
    await api.deleteStage(st.id)
    await reload()
  } catch (e) { alert(e.message) }
}

function openSubjectModal(s) {
  subjectModal.value = s ? { id: s.id, key: s.key } : { id: null, key: '' }
  subjectForm.value = s
    ? { key: s.key, name: s.name, icon: s.icon || '📘', sort: s.sort || 0, syllabus_code: s.syllabus_code || '' }
    : { key: '', name: '', icon: '📘', sort: 0, syllabus_code: '' }
}
async function saveSubject() {
  if (!subjectForm.value.name.trim()) return alert('请填写名称')
  try {
    if (subjectModal.value?.id) {
      await api.updateSubject(subjectModal.value.id, subjectForm.value)
    } else {
      await api.createSubject({ ...subjectForm.value, stage_key: activeStage.value })
    }
    await reload()
    subjectModal.value = null
  } catch (e) { alert(e.message) }
}
async function removeSubject(s) {
  if (!confirm(`确定删除学科「${s.name}」？其下分组需先清空。`)) return
  try {
    await api.deleteSubject(s.id)
    await reload()
  } catch (e) { alert(e.message) }
}

async function reload() {
  await loadStagesSubjects()
  stages.value = getStages()
  subjects.value = getSubjects()
}
</script>

<style scoped>
.tabs { display: flex; gap: 8px; flex-wrap: wrap; }
.tab-btn {
  padding: 8px 14px; border: 1px solid var(--border); border-radius: 999px;
  background: #fff; cursor: pointer; font-size: 0.9rem; font-weight: 600;
  color: var(--text-light); transition: all 0.2s;
}
.tab-btn.active { background: var(--primary); border-color: var(--primary); color: #fff; }
.tab-count { font-size: 0.75rem; opacity: 0.8; margin-left: 4px; }
.add-stage { border-style: dashed; }
.stage-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.stage-info { display: flex; align-items: center; gap: 8px; }
.stage-icon { font-size: 1.4rem; }
.stage-actions { display: flex; gap: 8px; }
.subjects-list { display: flex; flex-direction: column; gap: 12px; }
.subject-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.subject-main { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 180px; }
.subject-icon { font-size: 1.6rem; }
.subject-name { font-weight: 700; font-size: 1.05rem; }
.subject-actions { display: flex; gap: 8px; }
.empty-tip { color: var(--text-light); padding: 20px; text-align: center; }

.modal {
  position: fixed; inset: 0; background: rgba(0,0,0,0.5);
  display: flex; align-items: center; justify-content: center; z-index: 1000;
}
.modal-content { width: 100%; max-width: 420px; }
.field label { display: block; font-weight: 600; margin-bottom: 6px; }
</style>
