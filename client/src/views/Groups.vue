<template>
  <div class="container">
    <div class="flex justify-between items-center flex-wrap gap-8">
      <h1>{{ subjectLabel }} · {{ categoryLabel }}</h1>
      <div class="flex gap-8 flex-wrap" v-if="supported">
        <button class="btn btn-ghost btn-sm" @click="doExportProgress">💾 备份我的进度</button>
        <template v-if="isAdmin">
          <button class="btn btn-ghost btn-sm" @click="doExport">⚡ 全库备份</button>
          <button class="btn btn-ghost btn-sm" @click="triggerImport">📥 导入 JSON</button>
          <button v-if="category === 'vocab'" class="btn btn-ghost btn-sm" :disabled="filling" @click="fillPhonetics">
            {{ filling ? '⏳ 补全中…' : '🔤 立即补全音标' }}
          </button>
          <input ref="fileInput" type="file" accept=".json" style="display:none" @change="handleImport">
          <button class="btn btn-primary btn-sm" @click="showCreate = true">+ 新建分组</button>
        </template>
      </div>
    </div>

    <!-- 分类切换 -->
    <div class="tabs mt-16">
      <button v-for="c in categories" :key="c.key"
        class="tab-btn" :class="{ active: c.key === category }"
        @click="switchCategory(c.key)">
        {{ c.icon }} {{ c.name }}
      </button>
    </div>

    <div class="text-light mt-8" v-if="isAdmin && supported && groups.length > 0">
      💾 内容为共享数据，请定期导出备份。
    </div>
    <div class="text-light mt-8" v-else-if="!isAdmin && supported">
      📖 内容由管理员统一维护，你可以自由学习和复习。
    </div>
    <div class="text-light mt-8" v-if="fillProgress">{{ fillProgress }}</div>

    <!-- 题库 / 考核 尚未开放 -->
    <div class="card mt-24 text-center" v-if="!supported">
      <div style="font-size:2rem">🚧</div>
      <p class="mt-8"><strong>{{ categoryLabel }}</strong> 正在建设中，敬请期待。</p>
      <p class="text-light mt-8">目前可用：词汇（闪卡 / 拼写）、知识点（闪卡 / 选择闯关）。</p>
    </div>

    <template v-else>
      <div class="card mt-24" v-if="groups.length === 0">
        <p class="text-center text-light">这个分类下还没有分组{{ isAdmin ? '，创建一个开始吧！' : '，请联系管理员添加内容。' }}</p>
      </div>

      <div class="groups-list mt-16">
        <div v-for="g in groups" :key="g.id" class="card group-item">
          <div class="group-row">
            <div class="group-info" @click="$router.push(groupEntryPath(g))">
              <div class="group-name">{{ g.name }}</div>
              <div class="text-light mt-8">{{ g.description || '暂无描述' }} · {{ g.word_count }} 个条目</div>
            </div>
            <div class="group-actions" @click.stop>
              <button class="btn btn-primary btn-sm" @click="$router.push(groupEntryPath(g))">进入 →</button>
              <template v-if="isAdmin">
                <button class="btn btn-ghost btn-sm" @click="editGroup(g)">编辑</button>
                <button class="btn btn-error btn-sm" @click="deleteGroup(g.id)">删除</button>
              </template>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 导入预检弹窗 -->
    <div class="modal" v-if="showImportModal" @click.self="showImportModal = false">
      <div class="modal-content card">
        <h2>📥 导入备份</h2>
        <p class="text-light mt-8" v-if="preview">
          {{ preview.scope === 'group' ? '单分组备份' : '全库备份' }}
          <span v-if="preview.exported_by"> · 导出者：{{ preview.exported_by }}</span>
          <span v-if="preview.version"> · 格式 v{{ preview.version }}</span>
        </p>

        <div class="import-mode mt-16">
          <button :class="['mode-btn', importMode === 'merge' ? 'active' : '']" @click="switchImportMode('merge')">
            合并（推荐）
          </button>
          <button :class="['mode-btn', importMode === 'replace' ? 'active' : '']" @click="switchImportMode('replace')">
            替换
          </button>
        </div>

        <div class="preview-box mt-16" v-if="preview">
          <div>新增分组：{{ preview.groups_new }} · 匹配分组：{{ preview.groups_matched }}</div>
          <div>新增条目：{{ preview.words_new }} · 更新条目：{{ preview.words_updated }}</div>
          <div v-if="importMode === 'replace'" class="text-error mt-8">
            ⚠️ 将清空 {{ preview.will_clear_groups }} 个分组、{{ preview.will_clear_words }} 个条目
          </div>
        </div>

        <div class="flex gap-8 mt-16 flex-wrap">
          <button class="btn btn-ghost flex-1" @click="showImportModal = false">取消</button>
          <button class="btn btn-ghost flex-1" @click="doImport(true)">先备份再导入</button>
          <button class="btn btn-primary flex-1" @click="doImport(false)">直接导入</button>
        </div>
      </div>
    </div>

    <!-- 新建/编辑弹窗 -->
    <div class="modal" v-if="showCreate || editingGroup" @click.self="closeModal">
      <div class="modal-content card">
        <h2>{{ editingGroup ? '编辑分组' : '新建分组' }}</h2>
        <p class="text-light mt-8" v-if="!editingGroup">归属：{{ subjectLabel }} · {{ categoryLabel }}</p>
        <div class="field mt-16">
          <label>分组名称</label>
          <input v-model="form.name" class="input" placeholder="例如：IGCSE 物理">
        </div>
        <div class="field">
          <label>描述（可选）</label>
          <input v-model="form.description" class="input" placeholder="例如：物理专业词汇">
        </div>
        <div class="flex gap-8 mt-16">
          <button class="btn btn-ghost flex-1" @click="closeModal">取消</button>
          <button class="btn btn-primary flex-1" @click="saveGroup">保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'
import { isAdmin } from '../session.js'
import { CATEGORIES, subjectName, categoryName, stageName, loadStagesSubjects } from '../subjects.js'

const route = useRoute()
const router = useRouter()
const groups = ref([])
const showCreate = ref(false)
const editingGroup = ref(null)
const form = ref({ name: '', description: '' })
const fileInput = ref(null)
const filling = ref(false)
const fillProgress = ref('')

const categories = CATEGORIES
const stage = computed(() => route.params.stage || 'igcse')
const subject = computed(() => route.params.subject || 'english')
const category = computed(() => route.params.category || 'vocab')
const subjectLabel = computed(() => `${stageName(stage.value)} · ${subjectName(stage.value, subject.value)}`)
const categoryLabel = computed(() => categoryName(category.value))
const supported = computed(() => ['vocab', 'knowledge', 'question', 'exam'].includes(category.value))

// 分组「进入」目标：词汇/知识点 → 词条列表；题库 → 题目；考核 → 试卷
function groupEntryPath(g) {
  if (category.value === 'question') return `/groups/${g.id}/questions`
  if (category.value === 'exam') return `/groups/${g.id}/exams`
  return `/groups/${g.id}/words`
}

function switchCategory(key) {
  router.push(`/s/${stage.value}/${subject.value}/${key}`)
}

onMounted(async () => {
  await loadStagesSubjects()
  loadGroups()
})
watch(() => [route.params.stage, route.params.subject, route.params.category], loadGroups)

// ========== 导出 / 导入 ==========

const showImportModal = ref(false)
const importFile = ref(null)
const importMode = ref('merge')
const preview = ref(null)

function stamp() {
  const d = new Date()
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

function downloadJson(data, name) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

async function doExport() {
  try {
    downloadJson(await api.exportData('full'), `study-backup-${stamp()}.json`)
    alert('✅ 全库备份已下载（含学习进度）')
  } catch (e) {
    alert('导出失败: ' + e.message)
  }
}

async function doExportProgress() {
  try {
    downloadJson(await api.exportProgress(), `my-progress-${stamp()}.json`)
    alert('✅ 我的学习进度已下载（只含你自己的记录）')
  } catch (e) {
    alert('备份失败: ' + e.message)
  }
}

function triggerImport() {
  fileInput.value?.click()
}

async function handleImport(e) {
  const file = e.target.files[0]
  if (!file) return
  try {
    const data = JSON.parse(await file.text())

    // 进度备份：只写当前账号，不动词库
    if (data.scope === 'progress') {
      const who = data.exported_by ? `「${data.exported_by}」的` : ''
      if (!confirm(`这是${who}学习进度备份，将写入你当前账号，不会改动词库。继续？`)) return
      const r = await api.importProgress(data)
      alert(`✅ 进度恢复完成：匹配 ${r.matched} 条，未匹配 ${r.unmatched} 条，续学位置 ${r.progress_imported} 条`)
      return
    }

    importFile.value = data
    importMode.value = 'merge'
    preview.value = await api.previewImport(data, 'merge')
    showImportModal.value = true
  } catch (e) {
    alert('读取文件失败: ' + e.message)
  } finally {
    e.target.value = ''
  }
}

async function switchImportMode(m) {
  if (!importFile.value || m === importMode.value) return
  importMode.value = m
  try {
    preview.value = await api.previewImport(importFile.value, m)
  } catch (e) {
    alert(e.message)
  }
}

async function doImport(withBackup) {
  if (!importFile.value) return
  const p = preview.value || {}
  if (importMode.value === 'replace') {
    const ok = confirm(
      `⚠️ 替换模式会删除 ${p.will_clear_groups || 0} 个分组、${p.will_clear_words || 0} 个条目，且无法撤销。\n确定继续？`)
    if (!ok) return
  }
  try {
    if (withBackup) {
      downloadJson(await api.exportData('full'), `study-snapshot-${stamp()}.json`)
    }
    const r = await api.importData(importFile.value, importMode.value)
    showImportModal.value = false
    alert(`✅ 导入完成\n新增分组 ${r.groups_created} · 匹配分组 ${r.groups_matched}\n新增条目 ${r.words_created} · 更新 ${r.words_updated}\n恢复学习记录 ${r.records_imported}（未匹配 ${r.records_unmatched}）`)
    await loadGroups()
  } catch (e) {
    alert('导入失败: ' + e.message)
  }
}

async function loadGroups() {
  if (!supported.value) {
    groups.value = []
    return
  }
  groups.value = await api.getGroups(subject.value, category.value, stage.value)
}

async function fillPhonetics() {
  if (filling.value) return
  filling.value = true
  let filled = 0
  try {
    // 每批 20 个，循环直到补完或本批一个都没补到（剩下的大概率是词典确实没有音标）
    for (let i = 0; i < 40; i++) {
      const r = await api.fillPhonetics(20)
      filled += r.filled || 0
      fillProgress.value = `🔤 已补全 ${filled} 个，剩余 ${r.pending} 个`
      if (!r.pending || !r.filled) break
    }
    alert(fillProgress.value + '\n（词组为逐词合成，个别词可能仍无音标）')
  } catch (e) {
    alert('补全失败: ' + e.message)
  } finally {
    filling.value = false
  }
}

function editGroup(g) {
  editingGroup.value = g
  form.value = { name: g.name, description: g.description || '' }
}

function closeModal() {
  showCreate.value = false
  editingGroup.value = null
  form.value = { name: '', description: '' }
}

async function saveGroup() {
  if (!form.value.name.trim()) return
  try {
    if (editingGroup.value) {
      await api.updateGroup(editingGroup.value.id, form.value.name, form.value.description)
    } else {
      await api.createGroup(form.value.name, form.value.description, stage.value, subject.value, category.value)
    }
    closeModal()
    await loadGroups()
  } catch (e) {
    alert(e.message)
  }
}

async function deleteGroup(id) {
  if (!confirm('确定删除这个分组？里面的词汇都会被删除。')) return
  try {
    await api.deleteGroup(id)
    await loadGroups()
  } catch (e) {
    alert(e.message)
  }
}
</script>

<style scoped>
.tabs { display: flex; gap: 8px; flex-wrap: wrap; }
.import-mode { display: flex; gap: 8px; }
.mode-btn {
  flex: 1;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: #fff;
  color: var(--text-light);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
}
.mode-btn.active { background: var(--primary); border-color: var(--primary); color: #fff; }
.preview-box {
  background: #f8fafc;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  font-size: 0.9rem;
  line-height: 1.8;
}
.tab-btn {
  padding: 8px 14px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: #fff;
  cursor: pointer;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-light);
  transition: all 0.2s;
}
.tab-btn:hover { border-color: var(--primary); color: var(--primary); }
.tab-btn.active { background: var(--primary); border-color: var(--primary); color: #fff; }

.groups-list { display: flex; flex-direction: column; gap: 16px; }
.group-item { transition: all 0.2s; }
.group-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.group-info { flex: 1; min-width: 160px; cursor: pointer; }
.group-info:hover .group-name { color: var(--primary); }
.group-name { font-weight: 700; font-size: 1.15rem; }
.group-actions { display: flex; gap: 8px; flex-wrap: wrap; }

@media (max-width: 768px) {
  .group-row { flex-direction: column; align-items: stretch; }
  .group-actions { justify-content: flex-start; }
  .group-actions .btn { min-height: 40px; }
}

.modal {
  position: fixed; inset: 0;
  background: rgba(0,0,0,0.5);
  display: flex; align-items: center; justify-content: center;
  z-index: 1000;
}
.modal-content { width: 100%; max-width: 420px; }
.field label { display: block; font-weight: 600; margin-bottom: 6px; }
</style>
