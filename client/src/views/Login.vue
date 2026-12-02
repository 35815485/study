<template>
  <div class="auth-page">
    <div class="auth-card card">
      <div class="auth-header">
        <div class="auth-logo">🎓</div>
        <h1>单词记忆大师</h1>
        <p class="text-light">互动式游戏学习 · 遗忘曲线科学记忆</p>
      </div>

      <div class="tabs">
        <button :class="['tab', mode === 'login' && 'active']" @click="mode = 'login'">登录</button>
        <button :class="['tab', mode === 'register' && 'active']" @click="mode = 'register'">注册</button>
      </div>

      <form class="form" @submit.prevent="handleSubmit">
        <div class="field">
          <label>用户名</label>
          <input v-model="username" class="input" placeholder="请输入用户名" autocomplete="username">
        </div>
        <div class="field">
          <label>密码</label>
          <input v-model="password" type="password" class="input" placeholder="请输入密码" autocomplete="current-password">
        </div>
        <div v-if="error" class="error">{{ error }}</div>
        <button type="submit" class="btn btn-primary btn-lg" style="width: 100%" :disabled="loading">
          {{ loading ? '处理中...' : (mode === 'login' ? '登录' : '注册') }}
        </button>
      </form>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { applySession } from '../session.js'

const router = useRouter()
const mode = ref('login')
const username = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)

async function handleSubmit() {
  error.value = ''
  loading.value = true
  try {
    const result = mode.value === 'login'
      ? await api.login(username.value, password.value)
      : await api.register(username.value, password.value)
    localStorage.setItem('token', result.token)
    applySession({ username: result.username, role: result.role })
    router.push('/')
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.auth-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #6366f1, #8b5cf6, #ec4899);
  padding: 20px;
}
.auth-card { width: 100%; max-width: 400px; padding: 32px; }
.auth-header { text-align: center; margin-bottom: 24px; }
.auth-logo { font-size: 3.5rem; margin-bottom: 8px; }
.auth-header h1 { font-size: 1.8rem; margin-bottom: 4px; }
.tabs { display: flex; gap: 8px; margin-bottom: 20px; }
.tab {
  flex: 1; padding: 10px; border-radius: 10px;
  font-weight: 600; color: var(--text-light);
  transition: all 0.2s;
}
.tab.active { background: var(--primary); color: white; }
.field { margin-bottom: 14px; }
.field label { display: block; font-weight: 600; margin-bottom: 6px; font-size: 0.9rem; }
.error {
  background: #fef2f2; color: var(--error);
  padding: 10px; border-radius: 8px;
  font-size: 0.9rem; margin-bottom: 12px;
}
</style>
