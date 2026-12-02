<template>
  <div class="container">
    <button class="btn btn-ghost btn-sm mb-8" @click="$router.push('/groups')">← 返回词汇组</button>
    <h1>👑 账号管理</h1>
    <p class="text-light mt-8">词库为共享数据：管理员可以维护分组和单词，普通账号只能学习。</p>

    <div class="card mt-16" v-if="loading">加载中...</div>

    <div class="users-list mt-16" v-else>
      <div v-for="u in users" :key="u.id" class="card user-item">
        <div class="user-main">
          <div class="user-name">
            {{ u.username }}
            <span v-if="u.role === 'admin'" class="tag-admin">管理员</span>
            <span v-else class="tag-user">普通</span>
          </div>
          <div class="text-light mt-8">注册于 {{ formatDate(u.created_at) }}</div>
        </div>
        <div class="user-actions">
          <button v-if="u.role !== 'admin'" class="btn btn-primary btn-sm"
            :disabled="busy" @click="changeRole(u, 'admin')">设为管理员</button>
          <button v-else class="btn btn-ghost btn-sm"
            :disabled="busy || u.id === myId" @click="changeRole(u, 'user')">取消管理员</button>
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
const users = ref([])
const loading = ref(true)
const busy = ref(false)
const myId = ref(null)

onMounted(async () => {
  if (!isAdmin.value) {
    router.push('/')
    return
  }
  try {
    const me = await api.me()
    myId.value = me.id
    users.value = await api.getUsers()
  } catch (e) {
    alert(e.message)
  } finally {
    loading.value = false
  }
})

function formatDate(s) {
  if (!s) return '-'
  const d = new Date(s.replace(' ', 'T'))
  if (isNaN(d.getTime())) return s
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function changeRole(user, role) {
  const label = role === 'admin' ? '设为管理员' : '取消管理员'
  if (!confirm(`确定要把「${user.username}」${label}吗？`)) return
  busy.value = true
  try {
    await api.setUserRole(user.id, role)
    users.value = await api.getUsers()
  } catch (e) {
    alert(e.message)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.users-list { display: flex; flex-direction: column; gap: 12px; }
.user-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.user-main { flex: 1; min-width: 160px; }
.user-name { font-weight: 700; font-size: 1.05rem; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tag-admin {
  background: #eef2ff; color: var(--primary);
  border-radius: 999px; padding: 2px 10px; font-size: 0.75rem; font-weight: 700;
}
.tag-user {
  background: #f1f5f9; color: var(--text-light);
  border-radius: 999px; padding: 2px 10px; font-size: 0.75rem; font-weight: 600;
}
.user-actions { display: flex; gap: 8px; }

@media (max-width: 768px) {
  .user-actions { width: 100%; }
  .user-actions .btn { flex: 1; min-height: 42px; }
}
</style>
