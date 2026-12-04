<template>
  <div class="container">
    <h1>🔄 今日复习</h1>
    <p class="text-light mt-8">基于艾宾浩斯遗忘曲线，这些单词到了该复习的时间啦</p>

    <!-- 待复习列表 -->
    <template v-if="phase === 'list'">
      <div class="card mt-24" v-if="dueWords.length === 0">
        <div class="text-center">
          <div class="empty-icon">🎉</div>
          <h2>太棒了！今天没有需要复习的单词</h2>
          <p class="text-light mt-8">去学习新单词吧！</p>
          <button class="btn btn-primary mt-16" @click="$router.push('/groups')">去词汇组</button>
        </div>
      </div>

      <template v-else>
        <div class="card mt-24 summary-card">
          <div class="flex justify-between items-center">
            <div>
              <div class="text-lg font-bold">今日共 {{ dueWords.length }} 个单词</div>
              <div class="text-light">预计 5-10 分钟</div>
            </div>
            <button class="btn btn-primary btn-lg" @click="startReview">🚀 开始复习</button>
          </div>
        </div>

        <div class="card mt-16">
          <h3>待复习单词列表</h3>
          <div class="mt-16 review-list">
            <div v-for="(w, i) in dueWords" :key="w.id" class="review-item">
              <div class="review-num">{{ i + 1 }}</div>
              <div class="review-body">
                <div class="flex items-center gap-8">
                  <strong>{{ w.word }}</strong>
                  <span v-if="w.level > 0" class="level-mini">L{{ w.level }}</span>
                </div>
                <div class="text-light mt-4 text-sm">{{ w.english_def }}</div>
                <div class="text-light text-sm">{{ w.chinese_def }}</div>
              </div>
            </div>
          </div>
        </div>
      </template>
    </template>

    <!-- 复习中：闪卡 -->
    <template v-else-if="phase === 'reviewing'">
      <div class="flex justify-between items-center">
        <div>{{ currentIdx + 1 }} / {{ dueWords.length }}</div>
        <button class="btn btn-ghost btn-sm" @click="phase = 'list'">退出</button>
      </div>

      <div class="progress-bar mt-8">
        <div class="progress-fill" :style="{ width: (currentIdx / dueWords.length * 100) + '%' }"></div>
      </div>

      <div class="flip-card mt-24" :class="{ flipped: flipped }" @click="flipped = !flipped">
        <div class="flip-card-inner">
          <div class="flip-card-front">
            <div class="word-big">{{ currentWord.word }}</div>
            <div v-if="phoneOf(currentWord)" class="word-phone">{{ phoneOf(currentWord) }}</div>
            <button class="btn btn-ghost btn-sm mt-16" @click.stop="speak(currentWord.word)">🔊 听发音</button>
            <Recorder :word="currentWord.word" />
            <div class="text-sub mt-16 text-center">点击查看解释</div>
          </div>
          <div class="flip-card-back">
            <div class="def-en">{{ currentWord.english_def }}</div>
            <div class="def-cn mt-8">{{ currentWord.chinese_def }}</div>
            <div class="text-sub mt-16 text-center">👆 点击翻回</div>
          </div>
        </div>
      </div>

      <div class="flex justify-center gap-8 mt-24">
        <button class="btn btn-error btn-lg" :disabled="!flipped" @click="submitAnswer(false)">
          ❌ 还没记住
        </button>
        <button class="btn btn-success btn-lg" :disabled="!flipped" @click="submitAnswer(true)">
          ✅ 记住了
        </button>
      </div>
    </template>

    <!-- 完成 -->
    <template v-else>
      <div class="card mt-24 text-center">
        <div class="finish-icon">🎊</div>
        <h2>今日复习完成！</h2>
        <div class="mt-16 flex justify-center gap-32">
          <div>
            <div class="stat-num correct">{{ resultCorrect }}</div>
            <div class="text-light">记住了</div>
          </div>
          <div>
            <div class="stat-num wrong">{{ resultWrong }}</div>
            <div class="text-light">没记住</div>
          </div>
        </div>
        <button class="btn btn-primary mt-24" @click="phase = 'list'; load()">返回列表</button>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { api } from '../api.js'
import { speak as playSpeak, preloadVoices, getAccent } from '../speech.js'
import Recorder from '../components/Recorder.vue'

const dueWords = ref([])
const currentIdx = ref(0)
const flipped = ref(false)
const phase = ref('list') // list | reviewing | done
const resultCorrect = ref(0)
const resultWrong = ref(0)

const currentWord = computed(() => dueWords.value[currentIdx.value] || {})

const accent = ref(getAccent())

function phoneOf(w) {
  if (!w) return ''
  const raw = accent.value === 'uk' ? w.uk_phone : w.us_phone
  return raw ? `/${raw}/` : ''
}

// 缺音标时按需查询，保证复习卡片也能显示
async function ensurePhone(w) {
  if (!w || !w.word) return
  if (w.us_phone || w.uk_phone) return
  try {
    // force=1：实时补全，绕过后台补全的失败上限
    const p = await api.getPhonetic(w.word, true)
    if (p && (p.us || p.uk)) {
      w.us_phone = p.us || ''
      w.uk_phone = p.uk || ''
    }
  } catch (e) { /* 音标缺失不影响复习 */ }
}

watch(currentWord, (w) => { ensurePhone(w) }, { immediate: true })

onMounted(async () => {
  preloadVoices() // 预加载语音
  load()
})

async function load() {
  dueWords.value = await api.getDueWords()
  currentIdx.value = 0
  flipped.value = false
  resultCorrect.value = 0
  resultWrong.value = 0
}

function startReview() {
  phase.value = 'reviewing'
}

async function speak(text) {
  try { await playSpeak(text) } catch (e) { console.warn('语音失败:', e) }
}

async function submitAnswer(correct) {
  if (!flipped.value) return
  if (correct) resultCorrect.value++
  else resultWrong.value++
  await api.submitReview(currentWord.value.id, correct)
  flipped.value = false
  if (currentIdx.value < dueWords.value.length - 1) {
    currentIdx.value++
  } else {
    phase.value = 'done'
  }
}
</script>

<style scoped>
.summary-card {
  background: linear-gradient(135deg, #fef3c7, #fde68a);
  border-left: 4px solid var(--warning);
}
.empty-icon { font-size: 4rem; margin-bottom: 8px; }
.review-list { display: flex; flex-direction: column; gap: 8px; }
.review-item {
  display: flex; gap: 12px;
  padding: 12px; border-radius: 10px;
  background: #f8fafc; border-left: 3px solid var(--primary-light);
}
.review-num {
  width: 28px; height: 28px; border-radius: 50%;
  background: var(--primary); color: white;
  display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: 0.85rem; flex-shrink: 0;
}
.level-mini {
  background: var(--warning); color: white;
  font-size: 0.7rem; padding: 1px 6px; border-radius: 8px;
}
.text-sm { font-size: 0.85rem; }
.text-lg { font-size: 1.1rem; }

.flip-card { perspective: 1000px; min-height: 280px; }
.flip-card-inner { position: relative; width: 100%; min-height: 280px; transition: transform 0.6s; transform-style: preserve-3d; }
.flip-card.flipped .flip-card-inner { transform: rotateY(180deg); }
.flip-card-front, .flip-card-back {
  position: absolute; width: 100%; min-height: 280px;
  backface-visibility: hidden; border-radius: var(--radius);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  padding: 30px; text-align: center;
}
.flip-card-front { background: linear-gradient(135deg, #6366f1, #8b5cf6); color: white; }
/* 复习卡正面同为靛蓝渐变，ghost 按钮需白色样式才可见 */
.flip-card-front :deep(.btn-ghost) { color: #fff; border-color: rgba(255,255,255,0.6); }
.flip-card-front :deep(.btn-ghost:hover) { background: rgba(255,255,255,0.15); }
.flip-card-back { background: white; border: 3px solid var(--primary-light); transform: rotateY(180deg); }
.word-big { font-size: 2.5rem; font-weight: 800; letter-spacing: 2px; }
.word-phone { margin-top: 6px; font-size: 1rem; opacity: 0.85; letter-spacing: 1px; }
.def-en { font-size: 1.1rem; font-weight: 600; }
.def-cn { color: var(--text-light); }
.text-sub { color: rgba(255,255,255,0.8); }

.finish-icon { font-size: 4rem; margin-bottom: 8px; }
.stat-num { font-size: 2rem; font-weight: 700; }
.stat-num.correct { color: var(--success); }
.stat-num.wrong { color: var(--error); }
</style>
