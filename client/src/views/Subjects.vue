<template>
  <div class="container">
    <!-- 学科入口：按阶段分区竖排 -->
    <h2>📚 选择学科</h2>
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

const groups = ref([])
const stages = ref([])

function countOf(stage, subject) {
  return groups.value.filter(g => g.stage === stage && g.subject === subject).length
}

onMounted(async () => {
  try {
    groups.value = await api.getGroups()
  } catch (e) {
    console.error(e)
  }
  await loadStagesSubjects()
  stages.value = getStages()
})
</script>

<style scoped>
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
