<template>
  <div class="container">
    <div class="flex justify-between items-center">
      <h1>❌ 错词本</h1>
      <button class="btn btn-ghost btn-sm" @click="$router.push('/')">← 返回首页</button>
    </div>
    <p class="text-light mt-8">
      共 <strong class="text-primary">{{ words.length }}</strong> 个词 · 连续答对 3 次自动移出
    </p>

    <!-- 按错误次数筛选 -->
    <div v-if="words.length > 0" class="filter-row mt-8">
      <button :class="['filter-btn', filterMode === 'all' ? 'active' : '']" @click="filterMode = 'all'">
        全部 {{ words.length }}
      </button>
      <button :class="['filter-btn', filterMode === 'three' ? 'active' : '']" @click="filterMode = 'three'">
        错 ≥3 次 {{ heavyWrongCount }}
      </button>
    </div>

    <div v-if="words.length === 0" class="card mt-24 text-center">
      <div style="font-size:3rem">🎉</div>
      <h2 class="mt-8">错词本是空的</h2>
      <p class="text-light mt-8">继续保持，去学点新词吧</p>
      <button class="btn btn-primary mt-16" @click="$router.push('/groups')">去学新词 →</button>
    </div>

    <template v-else>
      <div class="practice-row mt-16">
        <button class="btn btn-primary btn-lg" @click="practice('flashcard')">🎴 专项闪卡</button>
        <button class="btn btn-ghost btn-lg" @click="practice('spelling')">✍️ 专项拼写</button>
        <button class="btn btn-ghost btn-lg" @click="practice('choice')">🎯 专项选择</button>
        <button class="btn btn-ghost btn-lg" @click="practice('meaning')">💡 专项释义</button>
      </div>

      <div class="card mt-24">
        <div v-for="w in shown" :key="w.id" class="mistake-item">
          <div class="flex justify-between items-center">
            <div>
              <div class="m-word">{{ w.word }}</div>
              <div v-if="phoneOf(w)" class="m-phone">{{ phoneOf(w) }}</div>
              <div class="text-light m-def">{{ w.chinese_def }}</div>
            </div>
            <div class="m-meta">
              <span class="m-wrong" :class="{ heavy: w.wrong_count >= 3 }">错 {{ w.wrong_count }} 次</span>
              <span class="m-streak" :class="{ done: w.mistake_streak >= 2 }">
                连对 {{ w.mistake_streak }}/3
              </span>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { getAccent } from '../speech.js'

const router = useRouter()
const words = ref([])
const accent = ref(getAccent())
const filterMode = ref('all')

// 错 ≥3 次的“重点错词”
const heavyWrongCount = computed(() => words.value.filter(w => Number(w.wrong_count) >= 3).length)
const shown = computed(() =>
  filterMode.value === 'three'
    ? words.value.filter(w => Number(w.wrong_count) >= 3)
    : words.value
)

function phoneOf(w) {
  const raw = accent.value === 'uk' ? w.uk_phone : w.us_phone
  return raw ? `/${raw}/` : ''
}

function practice(mode) {
  router.push(`/play/${mode}/mistakes`)
}

onMounted(async () => {
  try {
    words.value = await api.getMistakes()
  } catch (e) {
    console.error(e)
  }
})
</script>

<style scoped>
.practice-row { display: flex; gap: 12px; flex-wrap: wrap; }
.mistake-item { padding: 14px 0; border-bottom: 1px solid var(--border); }
.mistake-item:last-child { border-bottom: none; }
.m-word { font-size: 1.15rem; font-weight: 700; }
.m-phone { color: var(--text-light); font-size: 0.9rem; margin-top: 2px; }
.m-def { font-size: 0.88rem; margin-top: 4px; }
.m-meta { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.m-wrong {
  font-size: 0.8rem; color: var(--error);
  background: rgba(239, 68, 68, 0.1); padding: 2px 8px; border-radius: 999px;
}
.m-wrong.heavy {
  background: var(--error); color: #fff; font-weight: 700;
}
.filter-row { display: flex; gap: 8px; flex-wrap: wrap; }
.filter-btn {
  border: 1px solid var(--border); background: #fff; color: var(--text-light);
  border-radius: 999px; padding: 6px 14px; font-size: 0.85rem; font-weight: 600;
  cursor: pointer; transition: all 0.15s;
}
.filter-btn.active { background: var(--primary); border-color: var(--primary); color: #fff; }
.m-streak {
  font-size: 0.8rem; color: var(--text-light);
  border: 1px solid var(--border); padding: 2px 8px; border-radius: 999px;
}
.m-streak.done { color: var(--success); border-color: var(--success); }
.text-primary { color: var(--primary); }
</style>
