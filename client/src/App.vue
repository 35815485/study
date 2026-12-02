<template>
  <div id="app-root">
    <!-- 顶部导航 -->
    <header v-if="isLoggedIn" class="nav">
      <div class="nav-inner">
        <div class="nav-brand" @click="$router.push('/')">
          🎓 <span>单词记忆大师</span>
        </div>

        <nav class="nav-links">
          <router-link to="/" class="nav-link">🏠 首页</router-link>
          <router-link to="/groups" class="nav-link">📚 词汇组</router-link>
          <router-link to="/review" class="nav-link">🔄 复习</router-link>
          <router-link v-if="isAdmin" to="/admin" class="nav-link">👑 账号</router-link>
        </nav>

        <div class="nav-right">
          <span v-if="isAdmin" class="role-badge">管理员</span>
          <!-- 发音开关 -->
          <div class="accent-switch" @click="toggleAccent" title="点击切换英式/美式发音">
            <span class="accent-flag">{{ accent === 'uk' ? '🇬🇧' : '🇺🇸' }}</span>
            <span class="accent-label">{{ accent === 'uk' ? '英式' : '美式' }}</span>
          </div>
          <button class="btn btn-ghost btn-sm logout-btn" @click="logout">退出</button>
        </div>
      </div>
    </header>

    <main class="main">
      <router-view />
    </main>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { getAccent, setAccent, speak } from './speech.js'
import { isAdmin, applySession, clearSession } from './session.js'
import { api } from './api.js'

const router = useRouter()
const isLoggedIn = computed(() => !!localStorage.getItem('token'))

const accent = ref(getAccent())

onMounted(async () => {
  // 刷新角色，避免本地缓存过期
  if (!localStorage.getItem('token')) return
  try { applySession(await api.me()) } catch (e) { /* 忽略：401 由 api 层处理 */ }
})

function toggleAccent() {
  const next = accent.value === 'us' ? 'uk' : 'us'
  setAccent(next)
  accent.value = next
  speak('hello', { accent: next })
}

function logout() {
  localStorage.removeItem('token')
  clearSession()
  router.push('/login')
}
</script>

<style scoped>
.nav {
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  color: white;
  padding: 0 16px;
  box-shadow: 0 2px 10px rgba(99, 102, 241, 0.3);
  position: sticky;
  top: 0;
  z-index: 100;
}
.nav-inner {
  max-width: 1000px;
  margin: 0 auto;
  min-height: 60px;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 8px 0;
}
.nav-brand {
  font-size: 1.15rem;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.nav-links { display: flex; gap: 4px; flex: 1; flex-wrap: wrap; }
.nav-link {
  color: rgba(255,255,255,0.85);
  text-decoration: none;
  padding: 8px 12px;
  border-radius: 8px;
  font-weight: 500;
  font-size: 0.95rem;
  white-space: nowrap;
  transition: all 0.2s;
}
.nav-link:hover { background: rgba(255,255,255,0.15); color: white; }
.nav-link.router-link-active { background: rgba(255,255,255,0.25); color: white; }

.nav-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.main { min-height: calc(100vh - 60px); }

.role-badge {
  background: rgba(255,255,255,0.22);
  border: 1px solid rgba(255,255,255,0.4);
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  white-space: nowrap;
}

.btn-ghost.btn-sm { border-color: rgba(255,255,255,0.5); color: white; }
.btn-ghost.btn-sm:hover { background: rgba(255,255,255,0.2); }

.accent-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  background: rgba(255,255,255,0.15);
  border: 1px solid rgba(255,255,255,0.3);
  border-radius: 20px;
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 600;
  transition: all 0.2s;
  user-select: none;
  min-height: 38px;
}
.accent-switch:hover { background: rgba(255,255,255,0.25); }
.accent-flag { font-size: 1.05rem; }
.accent-label { color: white; white-space: nowrap; }

/* 手机端：导航换行、按钮更好点 */
@media (max-width: 768px) {
  .nav-brand span { display: none; }
  .nav-brand { font-size: 1.4rem; }
  .nav-inner { gap: 8px; }
  .nav-links { order: 3; width: 100%; justify-content: space-between; }
  .nav-link { padding: 10px 8px; font-size: 0.9rem; flex: 1; text-align: center; }
  .nav-right { margin-left: auto; }
  .logout-btn { min-height: 38px; }
}
</style>
