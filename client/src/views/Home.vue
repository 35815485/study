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

    <!-- 学科入口：按阶段分区竖排 -->
    <h2 class="mt-32">📚 选择学科</h2>
    <div v-for="st in stages" :key="st.key" class="stage-section mt-24">
      <div class="stage-title">
        <span class="stage-icon">{{ st.icon }}</span>
        <span>{{ st.name }}</span>
        <span class="stage-count">{{ subjectsOf(st.key).length }} 个学科</span>
      </div>
      <div class="subject-grid mt-16">
        <router-link v-for="s in subjectsOf(st.key)" :key="s.key"
          :to="`/s/${st.key}/${s.key}/vocab`" class="subject-card card">
          <div class="subject-icon">{{ s.icon }}</div>
          <div class="subject-name">{{ s.name }}</div>
          <div class="subject-meta">{{ countOf(st.key, s.key) }} 个分组</div>
        </router-link>
        <div v-if="subjectsOf(st.key).length === 0" class="empty-tip">暂无学科</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { api } from '../api.js'
import { loadStagesSubjects, getStages, subjectsOf } from '../subjects.js'

const username = localStorage.getItem('username') || '同学'
const stats = ref({})
const groups = ref([])
const dueCount = ref(0)
const mistakeCount = ref(0)
const stages = ref([])

function countOf(stage, subject) {
  return groups.value.filter(g => g.stage === stage && g.subject === subject).length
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
  await loadStagesSubjects()
  stages.value = getStages()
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

.subject-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px; }
.stage-section { border-top: 1px solid var(--border, #eee); padding-top: 20px; }
.stage-title { font-size: 1.15rem; font-weight: 700; display: flex; align-items: center; gap: 8px; }
.stage-icon { font-size: 1.3rem; }
.stage-count { font-size: 0.8rem; color: var(--text-light); font-weight: 400; margin-left: auto; }
.empty-tip { color: var(--text-light); padding: 16px; font-size: 0.9rem; }
.subject-card {
  cursor: pointer;
  text-decoration: none;
  color: inherit;
  text-align: center;
  padding: 20px 12px;
  transition: all 0.2s;
}
.subject-card:hover { transform: translateY(-4px); box-shadow: 0 8px 24px rgba(99,102,241,0.18); }
.subject-icon { font-size: 2.2rem; margin-bottom: 8px; }
.subject-name { font-weight: 700; font-size: 1.05rem; }
.subject-meta { color: var(--text-light); font-size: 0.82rem; margin-top: 4px; }
</style>
