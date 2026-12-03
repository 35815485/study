<template>
  <div class="container">
    <!-- 顶部 -->
    <div class="hero card">
      <h1>👋 你好，{{ username }}！</h1>
      <p class="text-light mt-8">今天想怎么学？</p>
    </div>

    <!-- 今日待复习 -->
    <div class="card mt-24 due-card" v-if="dueCount > 0">
      <div class="flex justify-between items-center">
        <div>
          <h2>🔄 今日待复习</h2>
          <p class="text-light mt-8">有 <strong class="text-primary">{{ dueCount }}</strong> 个单词需要你复习啦！</p>
        </div>
        <button class="btn btn-primary btn-lg" @click="$router.push('/review')">
          开始复习 →
        </button>
      </div>
    </div>

    <!-- 错词本 -->
    <div class="card mt-24 mistake-card" v-if="mistakeCount > 0">
      <div class="flex justify-between items-center">
        <div>
          <h2>❌ 错词本</h2>
          <p class="text-light mt-8">
            有 <strong class="text-danger">{{ mistakeCount }}</strong> 个单词还没攻克，连续答对 3 次即可移出
          </p>
        </div>
        <button class="btn btn-primary btn-lg" @click="$router.push('/mistakes')">
          去攻克 →
        </button>
      </div>
    </div>

    <!-- 统计卡片 -->
    <div class="stats-grid mt-24">
      <div class="card stat-card">
        <div class="stat-icon">📖</div>
        <div class="stat-value">{{ stats.totalWords || 0 }}</div>
        <div class="stat-label">总词汇量</div>
      </div>
      <div class="card stat-card success">
        <div class="stat-icon">✅</div>
        <div class="stat-value">{{ stats.masteredWords || 0 }}</div>
        <div class="stat-label">已掌握</div>
      </div>
      <div class="card stat-card warning">
        <div class="stat-icon">🎯</div>
        <div class="stat-value">{{ stats.accuracy || 0 }}%</div>
        <div class="stat-label">正确率</div>
      </div>
      <div class="card stat-card info">
        <div class="stat-icon">🔥</div>
        <div class="stat-value">{{ stats.totalCorrect || 0 }}</div>
        <div class="stat-label">累计答对</div>
      </div>
    </div>

    <!-- 快速入口 -->
    <h2 class="mt-32">🚀 快速开始</h2>
    <div class="games-grid mt-16">
      <router-link v-for="mode in modes" :key="mode.key"
        :to="`/groups`"
        class="game-card card"
        @click="selectMode(mode.key)">
        <div class="game-icon">{{ mode.icon }}</div>
        <div class="game-title">{{ mode.title }}</div>
        <div class="game-desc">{{ mode.desc }}</div>
      </router-link>
    </div>

    <!-- 分组预览 -->
    <h2 class="mt-32">📚 我的词汇组</h2>
    <div class="group-preview mt-16">
      <div v-for="g in groups" :key="g.id" class="card group-item"
        @click="$router.push(`/groups/${g.id}/words`)">
        <div class="flex justify-between items-center">
          <div>
            <div class="group-name">{{ g.name }}</div>
            <div class="text-light">{{ g.word_count }} 个单词</div>
          </div>
          <div class="text-primary">查看 →</div>
        </div>
      </div>
      <div v-if="groups.length === 0" class="card text-center text-light mt-16">
        还没有词汇组，<router-link to="/groups" class="text-primary">去创建一个吧</router-link>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { api } from '../api.js'

const username = localStorage.getItem('username') || '同学'
const stats = ref({})
const groups = ref([])
const dueCount = ref(0)
const mistakeCount = ref(0)
const selectedMode = ref('flashcard')

const modes = [
  { key: 'flashcard', icon: '🎴', title: '闪卡模式', desc: '翻转卡片记忆单词' },
  { key: 'spelling', icon: '✍️', title: '拼写挑战', desc: '看定义写单词' },
  { key: 'choice', icon: '🎯', title: '选择闯关', desc: '四选一选择题' },
  { key: 'listening', icon: '🎧', title: '听音选词', desc: '听发音选正确单词' }
]

function selectMode(key) {
  selectedMode.value = key
}

onMounted(async () => {
  try {
    const [s, gs, due] = await Promise.all([
      api.getStats(),
      api.getGroups(),
      api.getDueWords()
    ])
    stats.value = s
    groups.value = gs
    dueCount.value = due.length
    mistakeCount.value = s.mistakeWords || 0
  } catch (e) {
    console.error(e)
  }
})
</script>

<style scoped>
.hero {
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  color: white;
  padding: 32px;
}
.hero h1 { font-size: 2rem; }
.hero .text-light { color: rgba(255,255,255,0.8); }
.due-card { border-left: 4px solid var(--warning); }
.mistake-card { border-left: 4px solid var(--error); }
.text-danger { color: var(--error); }
.text-primary { color: var(--primary); }
.stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; }
.stat-card { text-align: center; padding: 20px; }
.stat-icon { font-size: 2rem; margin-bottom: 8px; }
.stat-value { font-size: 1.8rem; font-weight: 700; color: var(--text); }
.stat-label { color: var(--text-light); font-size: 0.85rem; margin-top: 4px; }
.stat-card.success .stat-value { color: var(--success); }
.stat-card.warning .stat-value { color: var(--warning); }
.stat-card.info .stat-value { color: var(--primary); }

.games-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }
.game-card { cursor: pointer; transition: all 0.2s; text-decoration: none; color: inherit; }
.game-card:hover { transform: translateY(-4px); box-shadow: 0 8px 30px rgba(99,102,241,0.2); }
.game-icon { font-size: 2.5rem; margin-bottom: 8px; }
.game-title { font-size: 1.1rem; font-weight: 700; margin-bottom: 4px; }
.game-desc { color: var(--text-light); font-size: 0.9rem; }

.group-item { cursor: pointer; transition: all 0.2s; margin-bottom: 12px; }
.group-item:hover { box-shadow: 0 8px 20px rgba(99,102,241,0.15); }
.group-name { font-weight: 700; font-size: 1.05rem; }
</style>
