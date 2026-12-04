<template>
  <div class="container">
    <div class="flex justify-between items-center flex-wrap gap-8">
      <h1>📚 我的词汇组</h1>
      <div class="flex gap-8 flex-wrap" v-if="isAdmin">
        <button class="btn btn-ghost btn-sm" @click="doExport">⚡ 导出备份</button>
        <button class="btn btn-ghost btn-sm" @click="triggerImport">📥 导入 JSON</button>
        <button class="btn btn-ghost btn-sm" :disabled="filling" @click="fillPhonetics">
          {{ filling ? '⏳ 补全中…' : '🔤 立即补全音标' }}
        </button>
        <input ref="fileInput" type="file" accept=".json" style="display:none" @change="handleImport">
        <button class="btn btn-primary btn-sm" @click="showCreate = true">+ 新建分组</button>
      </div>
    </div>
    <div class="text-light mt-8" v-if="isAdmin && groups.length > 0">💾 词库为共享数据，重新部署会丢失，请定期导出备份。</div>
    <div class="text-light mt-8" v-else-if="!isAdmin">📖 词库由管理员统一维护，你可以自由学习和复习。</div>
    <div class="text-light mt-8" v-if="fillProgress">{{ fillProgress }}</div>

    <div class="card mt-24" v-if="groups.length === 0">
      <p class="text-center text-light">还没有词汇组，创建一个开始吧！</p>
    </div>

    <div class="groups-list mt-16">
      <div v-for="g in groups" :key="g.id" class="card group-item">
        <div class="group-row">
          <div class="group-info" @click="$router.push(`/groups/${g.id}/words`)">
            <div class="group-name">{{ g.name }}</div>
            <div class="text-light mt-8">{{ g.description || '暂无描述' }} · {{ g.word_count }} 个单词</div>
          </div>
          <div class="group-actions" @click.stop>
            <button class="btn btn-primary btn-sm" @click="$router.push(`/groups/${g.id}/words`)">进入 →</button>
            <template v-if="isAdmin">
              <button class="btn btn-ghost btn-sm" @click="editGroup(g)">编辑</button>
              <button class="btn btn-error btn-sm" @click="deleteGroup(g.id)">删除</button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- 新建/编辑弹窗 -->
    <div class="modal" v-if="showCreate || editingGroup" @click.self="closeModal">
      <div class="modal-content card">
        <h2>{{ editingGroup ? '编辑分组' : '新建分组' }}</h2>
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
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { isAdmin } from '../session.js'

const router = useRouter()
const groups = ref([])
const showCreate = ref(false)
const editingGroup = ref(null)
const form = ref({ name: '', description: '' })
const fileInput = ref(null)
const filling = ref(false)
const fillProgress = ref('')

onMounted(loadGroups)

// ========== 导出 / 导入 ==========

async function doExport() {
  try {
    const data = await api.exportData()
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const d = new Date()
    a.href = url
    a.download = `vocab-backup-${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}.json`
    a.click()
    URL.revokeObjectURL(url)
    alert('✅ 导出成功！文件已下载')
  } catch (e) {
    alert('导出失败: ' + e.message)
  }
}

function triggerImport() {
  if (!confirm('⚠️ 导入会**替换**当前所有数据（分组、单词、学习记录）！\n确定要继续吗？')) return
  fileInput.value?.click()
}

async function handleImport(e) {
  const file = e.target.files[0]
  if (!file) return
  try {
    const text = await file.text()
    const data = JSON.parse(text)
    const result = await api.importData(data)
    alert(`✅ 导入成功！恢复 ${result.groups} 个分组，${result.words} 个单词`)
    await loadGroups()
  } catch (e) {
    alert('导入失败: ' + e.message)
  } finally {
    e.target.value = ''
  }
}

async function loadGroups() {
  groups.value = await api.getGroups()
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
      await api.createGroup(form.value.name, form.value.description)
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
