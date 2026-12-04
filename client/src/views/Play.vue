<template>
  <div class="container">
    <!-- 返回 -->
    <button class="btn btn-ghost btn-sm mb-16" @click="exit">
      ← {{ isMistakeSource ? '返回错词本' : '退出游戏' }}
    </button>

    <!-- 加载中 -->
    <div v-if="loading" class="card text-center">
      <p class="text-light">⏳ 载入中…</p>
    </div>

    <!-- 空状态 -->
    <div v-else-if="words.length === 0" class="card text-center">
      <p class="text-light">这个分组里还没有单词，先去添加吧！</p>
      <button class="btn btn-primary mt-16" @click="exit">返回</button>
    </div>

    <!-- 游戏主界面 -->
    <div v-else-if="!finished">
      <!-- 进度条 -->
      <div class="card progress-card">
        <div class="flex justify-between items-center mb-8">
          <strong>{{ modeTitle }}</strong>
          <span class="text-light">{{ currentIdx + 1 }} / {{ words.length }}</span>
        </div>
        <div class="progress-bar">
          <div class="progress-fill" :style="{ width: ((currentIdx) / words.length * 100) + '%' }"></div>
        </div>
        <div class="stats-mini mt-8 flex gap-16 text-light">
          <span>✅ {{ correctCount }}</span>
          <span>❌ {{ wrongCount }}</span>
        </div>

        <!-- 出词顺序：随机 / 顺序（顺序会记住上次位置） -->
        <div v-if="!isMistakeSource" class="order-switch mt-8">
          <button :class="['os-btn', orderMode === 'random' ? 'os-active' : '']" @click="switchMode('random')">
            🔀 随机
          </button>
          <button :class="['os-btn', orderMode === 'order' ? 'os-active' : '']" @click="switchMode('order')">
            ➡️ 顺序
          </button>
          <span v-if="orderMode === 'order'" class="os-tip">从上次位置接着</span>
        </div>

        <!-- 管理员设置的起始页：点确认后才生效 -->
        <div v-if="showStartHint" class="start-hint mt-8">
          <span>
            📌 管理员已设置本模式从第 {{ adminPage }} 页开始
            （第 {{ pageRangeText(adminPage) }} 个词，每页 {{ PAGE_SIZE }} 个）
          </span>
          <button class="btn btn-primary btn-sm start-hint-btn" @click="useStartPage">从该页开始</button>
        </div>
      </div>

      <!-- 该词历史答错次数 -->
      <div v-if="currentWrongCount > 0" class="wrong-flag mt-8">
        ⚠️ 这个词累计答错 {{ currentWrongCount }} 次
      </div>

      <!-- 语音状态提示 -->
      <div v-if="speechError" class="card mt-8 error-tip">⚠️ {{ speechError }}</div>

      <!-- ========== 闪卡模式 ========== -->
      <div v-if="mode === 'flashcard'" class="game-area mt-16">
        <!-- 闪卡：点击卡片翻；按钮独立，不冒泡 -->
        <div class="flip-card" :class="{ flipped: flipped }">
          <div class="flip-card-inner" @click="flipped = !flipped">
            <div class="flip-card-front">
              <div class="word-big">{{ currentWord.word }}</div>
              <div v-if="phoneOf(currentWord)" class="word-phone">{{ phoneOf(currentWord) }}</div>
              <button class="btn btn-ghost btn-sm speak-btn mt-16" 
                @click.stop="playSpeak(currentWord.word)">🔊 听发音</button>
              <Recorder :word="currentWord.word" />
              <div class="text-sub mt-16 text-center">点击卡片查看解释</div>
            </div>
            <div class="flip-card-back">
              <div class="def-en">{{ currentWord.english_def }}</div>
              <div class="def-cn mt-8">{{ currentWord.chinese_def }}</div>
              <div class="text-sub mt-16 text-center">👆 点击卡片翻回</div>
            </div>
          </div>
        </div>
        <!-- 独立按钮区域，完全阻止冒泡 -->
        <div class="flex justify-center gap-8 mt-24" @click.stop>
          <button class="btn btn-error btn-lg" 
            :class="{ 'btn-disabled': !flipped }"
            :disabled="!flipped"
            @click="handleAnswer(false)">❌ 还没记住</button>
          <button class="btn btn-success btn-lg" 
            :class="{ 'btn-disabled': !flipped }"
            :disabled="!flipped"
            @click="handleAnswer(true)">✅ 记住了</button>
        </div>
        <div v-if="!flipped" class="text-center text-light mt-16">👆 先点一下卡片，翻过来看到解释后再选</div>
      </div>

      <!-- ========== 拼写挑战 ========== -->
      <div v-else-if="mode === 'spelling'" class="game-area mt-16">
        <div class="card spelling-card text-center">
          <div class="def-en">{{ currentWord.english_def }}</div>
          <!-- 中文释义默认模糊，点一下才显示，避免直接照中文拼写 -->
          <div v-if="currentWord.chinese_def" class="def-cn mt-8 cn-blur"
            :class="{ revealed: showCn }" @click="showCn = true">
            {{ currentWord.chinese_def }}
          </div>
          <button class="btn btn-ghost btn-sm mt-16" @click="playSpeak(currentWord.word)">🔊 听发音提示</button>
        </div>
        <div class="card mt-16">
          <label class="block mb-8 font-bold">请输入单词：</label>
          <input v-model="userInput" ref="spellingInput" class="input input-lg"
            :disabled="answered && !needRewrite"
            @keyup.enter="handleEnter"
            placeholder="输入你听到的单词..."
            :class="{ 'input-correct': answered && (isCorrect || rewriteOk), 'input-wrong': answered && !isCorrect && !rewriteOk }">
          <div v-if="answered" class="feedback mt-16" :class="isCorrect || rewriteOk ? 'correct' : 'wrong'">
            <template v-if="isCorrect">🎉 太棒了！</template>
            <template v-else-if="!rewriteOk && !userInput.trim()">😅 正确答案是: {{ currentWord.word }}，请照着拼写一遍才能继续</template>
            <template v-else-if="!rewriteOk">✍️ 继续输入正确拼写（清空输入可再看答案）</template>
            <template v-else>✅ 订正正确，可以继续了</template>
          </div>
          <div class="flex gap-8 mt-16">
            <button v-if="!answered" class="btn btn-primary flex-1 btn-lg" @click="handleCheckSpelling">检查</button>
            <button v-else-if="needRewrite && !rewriteOk" class="btn btn-primary flex-1 btn-lg" disabled>
              ✍️ 请先拼写正确
            </button>
            <button v-else class="btn btn-primary flex-1 btn-lg" @click="goNext">下一个 →</button>
          </div>
        </div>
      </div>

      <!-- ========== 选择闯关 ========== -->
      <div v-else-if="mode === 'choice'" class="game-area mt-16">
        <div class="card text-center">
          <div class="def-en">{{ currentWord.english_def }}</div>
          <div class="def-cn mt-8">{{ currentWord.chinese_def }}</div>
          <button class="btn btn-ghost btn-sm mt-16" @click="playSpeak(currentWord.word)">🔊 听发音</button>
        </div>
        <div class="choices-grid mt-16">
          <button v-for="(opt, i) in choices" :key="'c' + i"
            class="choice-btn card"
            :class="choiceClass(i)"
            :disabled="answered"
            @click="handleChoose(i)">
            <span class="opt-letter">{{ String.fromCharCode(65 + i) }}</span>
            <span class="opt-text">{{ opt }}</span>
          </button>
        </div>
        <div v-if="answered" class="choice-feedback" :class="isCorrect ? 'correct' : 'wrong'">
          {{ isCorrect ? '🎉 对了！' : `😅 正确答案是 ${currentWord.word}` }}
        </div>
        <div class="text-center mt-16">
          <button v-if="answered" class="btn btn-primary btn-lg" @click="goNext">下一个 →</button>
        </div>
      </div>

      <!-- ========== 释义选择（单词+英文释义 → 选中文） ========== -->
      <div v-else-if="mode === 'meaning'" class="game-area mt-16">
        <div class="card text-center">
          <div class="word-big">{{ currentWord.word }}</div>
          <div v-if="phoneOf(currentWord)" class="word-phone">{{ phoneOf(currentWord) }}</div>
          <div class="def-en mt-16">{{ currentWord.english_def }}</div>
          <button class="btn btn-ghost btn-sm mt-16" @click="playSpeak(currentWord.word)">🔊 听发音</button>
        </div>
        <div class="choices-grid mt-16">
          <button v-for="(opt, i) in choices" :key="'m' + i"
            class="choice-btn card"
            :class="choiceClass(i)"
            :disabled="answered"
            @click="handleChoose(i)">
            <span class="opt-letter">{{ String.fromCharCode(65 + i) }}</span>
            <span class="opt-text">{{ opt }}</span>
          </button>
        </div>
        <div v-if="answered" class="choice-feedback" :class="isCorrect ? 'correct' : 'wrong'">
          {{ isCorrect ? '🎉 对了！' : `😅 正确答案：${correctText}` }}
        </div>
        <div class="text-center mt-16">
          <button v-if="answered" class="btn btn-primary btn-lg" @click="goNext">下一个 →</button>
        </div>
      </div>
    </div>
    <template v-else>
      <div class="card finish-card text-center">
        <div class="finish-icon">🏆</div>
        <h2>太棒啦！完成了！</h2>
        <div class="mt-16 finish-stats">
          <div class="finish-stat">
            <div class="finish-num correct">{{ correctCount }}</div>
            <div class="text-light">答对</div>
          </div>
          <div class="finish-stat">
            <div class="finish-num wrong">{{ wrongCount }}</div>
            <div class="text-light">答错</div>
          </div>
          <div class="finish-stat">
            <div class="finish-num">{{ accuracy }}%</div>
            <div class="text-light">正确率</div>
          </div>
        </div>
        <p v-if="orderMode === 'order'" class="text-light mt-8">
          顺序模式：下次进入将从第 1 个单词重新开始
        </p>
        <div class="flex gap-8 mt-24">
          <button class="btn btn-ghost flex-1" @click="exit">返回</button>
          <button class="btn btn-primary flex-1" @click="restart">🔄 再来一轮</button>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'
import { speak, preloadVoices, listVoices, getAccent } from '../speech.js'
import Recorder from '../components/Recorder.vue'

const route = useRoute()
const router = useRouter()
const mode = route.params.mode
const groupId = route.params.groupId
const isMistakeSource = computed(() => groupId === 'mistakes')

const words = ref([])
const loading = ref(true)
const rawWords = ref([])          // 接口原始顺序（按 id 升序），切换模式时用于重排
const orderMode = ref('random')   // random | order
const lastWordId = ref(null)      // 顺序模式下最后完成的词，用于下次续学
const PAGE_SIZE = 20              // 起始页配置：每页词数
const adminPage = ref(1)          // 管理员为该模式设置的起始页
const usedPage = ref(0)           // 当前用户已确认采用的起始页（0 = 未确认）
const showCn = ref(false)         // 拼写模式下中文释义是否已点开
const currentIdx = ref(0)
const correctCount = ref(0)
const wrongCount = ref(0)
const finished = ref(false)
const flipped = ref(false)
const userInput = ref('')
const answered = ref(false)
const isCorrect = ref(false)
const selectedChoice = ref(-1)
const choices = ref([])
const spellingInput = ref(null)
const needRewrite = ref(false)
const speechError = ref('')
const isProcessing = ref(false) // 防重入锁

const modeTitle = computed(() => {
  const base = {
    flashcard: '🎴 闪卡模式',
    spelling: '✍️ 拼写挑战',
    choice: '🎯 选择闯关',
    meaning: '💡 释义选择'
  }[mode] || '游戏'
  return isMistakeSource.value ? `❌ 错词专项 · ${base}` : base
})

const currentWord = computed(() => words.value[currentIdx.value] || {})

// 该词历史累计答错次数（本地作答后立即累加，不用等接口）
const currentWrongCount = computed(() => Number(currentWord.value.wrong_count || 0))

// 释义选项的正确答案：中文释义，缺失时用英文释义兜底
function answerTextOf(w) {
  if (!w) return ''
  return w.chinese_def || w.english_def || ''
}

const correctText = computed(() =>
  mode === 'meaning' ? answerTextOf(currentWord.value) : currentWord.value.word
)

const accent = ref(getAccent())

// 按英/美开关显示音标
function phoneOf(w) {
  if (!w) return ''
  const raw = accent.value === 'uk' ? w.uk_phone : w.us_phone
  return raw ? `/${raw}/` : ''
}

// 音标可能还在后台补全中：缺了就按需查询，保证闪卡上能显示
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
  } catch (e) { /* 音标缺失不影响学习 */ }
}

watch(currentWord, (w) => { ensurePhone(w) }, { immediate: true })

const accuracy = computed(() => {
  const total = correctCount.value + wrongCount.value
  return total > 0 ? Math.round(correctCount.value / total * 100) : 0
})

// ========== 语音 ==========

async function playSpeak(text) {
  speechError.value = ''
  const result = await speak(text)
  if (result.error) {
    speechError.value = '⚠️ 发音失败: ' + result.error
  }
}

async function checkVoices() {
  await preloadVoices()
  const voices = listVoices()
  const enVoices = voices.filter(v => (v.lang || '').toLowerCase().startsWith('en'))
  console.log('[voices] 总共', voices.length, '个, 英文', enVoices.length, '个')
}

// ========== 生命周期 ==========

onMounted(async () => {
  // 已下线的模式（如 listening）直接跳回，避免出现空白页面
  if (!['flashcard', 'spelling', 'choice', 'meaning'].includes(mode)) {
    router.replace(isMistakeSource.value ? '/mistakes' : `/groups/${groupId}/words`)
    return
  }
  checkVoices()
  try {
    const ws = isMistakeSource.value
      ? await api.getMistakes()
      : await api.getWords(groupId)
    if (ws.length === 0) {
      if (isMistakeSource.value) {
        alert('错词本是空的，先去学点新词吧')
        router.push('/mistakes')
      }
      return
    }
    rawWords.value = ws

    if (!isMistakeSource.value) {
      try {
        const prog = await api.getProgress(groupId)
        orderMode.value = prog.order_mode === 'order' ? 'order' : 'random'
        lastWordId.value = prog.last_word_id == null ? null : Number(prog.last_word_id)
      } catch (e) { /* 进度读取失败不影响学习，按随机处理 */ }

      try {
        const [cfg, mine] = await Promise.all([
          api.getModeConfig(groupId),
          api.getModeProgress(groupId)
        ])
        adminPage.value = Number(cfg && cfg[mode]) || 1
        usedPage.value = Number(mine && mine[mode]) || 0
      } catch (e) { /* 起始页读取失败按默认处理 */ }
    }

    applyOrder()
  } catch (e) {
    alert(e.message)
    router.push(isMistakeSource.value ? '/mistakes' : '/groups')
  } finally {
    loading.value = false
  }
})

// currentIdx 变化时准备下一题
watch(currentIdx, () => {
  prepareQuestion()
})

function prepareQuestion() {
  flipped.value = false
  userInput.value = ''
  answered.value = false
  isCorrect.value = false
  selectedChoice.value = -1
  isProcessing.value = false
  speechError.value = ''
  needRewrite.value = false
  showCn.value = false

  // 选择类模式：先生成选项
  if (mode === 'choice' || mode === 'meaning') {
    buildChoices()
  }
  // 拼写模式：聚焦输入框
  if (mode === 'spelling') {
    nextTick(() => spellingInput.value?.focus())
  }
}

function buildChoices() {
  const current = currentWord.value
  if (!current || !current.word) {
    choices.value = ['?', '?', '?', '?']
    return
  }
  // 释义选择：选项是中文释义（缺失用英文兜底）；其它模式选项是英文单词
  const correct = mode === 'meaning' ? answerTextOf(current) : current.word
  const pool = words.value
    .filter(w => w.id !== current.id)
    .map(w => (mode === 'meaning' ? answerTextOf(w) : w.word))
    .filter(t => t && t !== correct)

  const distractors = [...new Set(pool)].sort(() => Math.random() - 0.5).slice(0, 3)
  choices.value = [correct, ...distractors].sort(() => Math.random() - 0.5)
}

// ========== 答题 handler（每种模式独立，互不干扰） ==========

// 答错回炉：把该词追加到本轮队列末尾，稍后再出现，直到答对一次
function requeueCurrent() {
  const w = currentWord.value
  if (!w || !w.id) return
  words.value.push({ ...w, __orig: false })
}

function markWrong() {
  const w = currentWord.value
  if (w) w.wrong_count = Number(w.wrong_count || 0) + 1
  requeueCurrent()
}

function handleAnswer(correct) {
  // 闪卡模式防重入：用 isProcessing 而不是 answered
  if (isProcessing.value) return
  if (!flipped.value) return
  isProcessing.value = true
  flipped.value = false

  if (correct) correctCount.value++
  else { wrongCount.value++; markWrong() }
  api.submitReview(currentWord.value.id, correct).catch(e => console.warn(e))

  setTimeout(() => {
    isProcessing.value = false
    goNext()
  }, 100)
}

function handleCheckSpelling() {
  if (answered.value) return
  const input = userInput.value.trim()
  if (!input) return

  const target = currentWord.value.word
  const isRight = input.toLowerCase() === target.toLowerCase()
  answered.value = true
  isCorrect.value = isRight
  if (isRight) correctCount.value++
  else {
    wrongCount.value++
    markWrong()
    // 答错后必须照着正确答案重新拼写一遍才能进入下一题
    needRewrite.value = true
    userInput.value = ''
    nextTick(() => spellingInput.value?.focus())
  }
  api.submitReview(currentWord.value.id, isRight).catch(e => console.warn(e))
}

// 订正校验：输入与正确答案一致才算通过（只控制能否继续，不改变已记录的对错）
const rewriteOk = computed(() => {
  if (!needRewrite.value) return false
  const target = String((currentWord.value && currentWord.value.word) || '').trim().toLowerCase()
  return target !== '' && userInput.value.trim().toLowerCase() === target
})

function handleEnter() {
  if (!answered.value) { handleCheckSpelling(); return }
  if (needRewrite.value && !rewriteOk.value) return
  goNext()
}

function handleChoose(i) {
  if (answered.value) return
  selectedChoice.value = i
  const chosen = choices.value[i]
  const isRight = chosen === correctText.value
  answered.value = true
  isCorrect.value = isRight
  if (isRight) correctCount.value++
  else { wrongCount.value++; markWrong() }
  api.submitReview(currentWord.value.id, isRight).catch(e => console.warn(e))
}

function choiceClass(i) {
  if (!answered.value) return ''
  const opt = choices.value[i]
  const correct = correctText.value
  if (opt === correct) return 'choice-correct'
  if (i === selectedChoice.value && opt !== correct) return 'choice-wrong'
  return 'choice-disabled'
}

// ========== 出词顺序：随机 / 顺序 ==========

function orderedWords() {
  return [...rawWords.value].sort((a, b) => a.id - b.id)
}

// 顺序模式从「上次完成的词」的下一个开始；找不到或已到末尾则从第 1 个开始
function startIndexOfOrder() {
  if (!lastWordId.value) return 0
  const list = orderedWords()
  const idx = list.findIndex(w => w.id === lastWordId.value)
  if (idx < 0) return 0
  const next = idx + 1
  return next >= list.length ? 0 : next
}

function setIndex(i) {
  // 索引没变时 watch 不会触发，这里手动刷新题目状态
  if (currentIdx.value === i) prepareQuestion()
  else currentIdx.value = i
}

function applyOrder() {
  if (orderMode.value === 'order') {
    words.value = orderedWords().map(w => ({ ...w, __orig: true }))
    setIndex(startIndexOfOrder())
  } else {
    // 已确认起始页时，只在「该页到末尾」的范围内打乱
    const startIdx = usedPage.value > 1
      ? Math.min((usedPage.value - 1) * PAGE_SIZE, Math.max(0, rawWords.value.length - 1))
      : 0
    words.value = orderedWords().slice(startIdx)
      .sort(() => Math.random() - 0.5)
      .map(w => ({ ...w, __orig: true }))
    setIndex(0)
  }
}

const totalPages = computed(() => Math.max(1, Math.ceil(rawWords.value.length / PAGE_SIZE)))

// 管理员设置的起始页与用户已确认的值不一致时才提示（点确认才生效）
const showStartHint = computed(() =>
  !isMistakeSource.value && adminPage.value > 1 && adminPage.value !== usedPage.value
)

function pageRangeText(p) {
  const start = (p - 1) * PAGE_SIZE + 1
  const end = Math.min(p * PAGE_SIZE, rawWords.value.length)
  return `${start}~${end}`
}

async function useStartPage() {
  const page = Math.min(Math.max(1, adminPage.value), totalPages.value)
  usedPage.value = page

  // 顺序模式：把续学锚点放在该页前一个词，下次进入自然从该页开始
  if (orderMode.value === 'order') {
    const ordered = orderedWords()
    const startIdx = (page - 1) * PAGE_SIZE
    const anchor = startIdx > 0 && ordered[startIdx - 1] ? ordered[startIdx - 1].id : 0
    lastWordId.value = anchor
    saveProgress(anchor)
  }

  api.saveModeProgress(groupId, mode, page).catch(() => { /* 保存失败不影响本次学习 */ })
  applyOrder()
}

function saveProgress(wordId) {
  if (isMistakeSource.value) return
  api.saveProgress(groupId, orderMode.value, wordId).catch(() => { /* 进度保存失败不影响学习 */ })
}

async function switchMode(m) {
  if (isMistakeSource.value || m === orderMode.value) return
  orderMode.value = m
  applyOrder()
  // 切到顺序时保留已有进度；切回随机时传 null，后端保留旧进度
  saveProgress(m === 'order' ? lastWordId.value : null)
}

function goNext() {
  speechError.value = ''
  const isLast = currentIdx.value >= words.value.length - 1
  // 顺序模式记录已完成的位置；本轮结束清零，下次从头开始
  if (orderMode.value === 'order') {
    let nextId
    if (isLast) nextId = 0
    else if (currentWord.value.__orig) nextId = currentWord.value.id
    else nextId = lastWordId.value // 回炉词不改变续学位置
    lastWordId.value = nextId
    saveProgress(nextId)
  }
  if (!isLast) currentIdx.value++ // 触发 watch → prepareQuestion
  else finished.value = true
}

function restart() {
  correctCount.value = 0
  wrongCount.value = 0
  finished.value = false
  if (orderMode.value === 'order') {
    lastWordId.value = 0
    saveProgress(0)
    words.value = orderedWords().map(w => ({ ...w, __orig: true }))
    setIndex(0)
  } else {
    words.value = [...rawWords.value].sort(() => Math.random() - 0.5).map(w => ({ ...w, __orig: true }))
    setIndex(0)
  }
}

function exit() {
  if (isMistakeSource.value) {
    router.push('/mistakes')
    return
  }
  router.push(`/groups/${groupId}/words`)
}
</script>

<style scoped>
.input-lg { font-size: 1.3rem; padding: 16px 20px; letter-spacing: 1px; text-align: center; }
.input-correct { border-color: var(--success); background: #f0fdf4; color: var(--success); }
.input-wrong { border-color: var(--error); background: #fef2f2; color: var(--error); }

.def-en { font-size: 1.1rem; font-weight: 600; }
.def-cn { color: var(--text-light); font-size: 1rem; }
.word-big { font-size: 2.8rem; font-weight: 800; letter-spacing: 2px; }
.word-phone { margin-top: 6px; font-size: 1.05rem; opacity: 0.85; letter-spacing: 1px; }
.text-sub { color: rgba(255,255,255,0.8); }
.speak-btn { color: white; border-color: rgba(255,255,255,0.5); }
.speak-btn:hover { background: rgba(255,255,255,0.15); }

/* 闪卡正面是靛蓝渐变，录音按钮需用白色描边才可见 */
.flip-card-front :deep(.btn-ghost) { color: #fff; border-color: rgba(255,255,255,0.6); }
.flip-card-front :deep(.btn-ghost:hover) { background: rgba(255,255,255,0.15); }

.flip-card { perspective: 1000px; min-height: 280px; }
.flip-card-inner {
  position: relative; width: 100%; min-height: 280px;
  transition: transform 0.6s; transform-style: preserve-3d;
  cursor: pointer;
}
.flip-card.flipped .flip-card-inner { transform: rotateY(180deg); }
.flip-card-front, .flip-card-back {
  position: absolute; width: 100%; min-height: 280px;
  backface-visibility: hidden; border-radius: var(--radius);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  padding: 30px; text-align: center;
}
.flip-card-front { background: linear-gradient(135deg, #6366f1, #8b5cf6); color: white; }
.flip-card-back { background: white; border: 3px solid var(--primary-light); transform: rotateY(180deg); }

.btn-disabled { opacity: 0.5; }

.choices-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.choice-btn {
  display: flex; align-items: center; gap: 10px;
  padding: 16px 20px; cursor: pointer;
  font-size: 1rem; font-weight: 600;
  text-align: left;
  transition: all 0.15s;
  border: 2px solid var(--border);
}
.choice-btn:hover:not(:disabled) { border-color: var(--primary); transform: translateY(-1px); box-shadow: 0 4px 12px rgba(99,102,241,0.15); }
.opt-letter {
  width: 28px; height: 28px; border-radius: 50%;
  background: var(--primary); color: white;
  display: flex; align-items: center; justify-content: center;
  font-size: 0.85rem; flex-shrink: 0;
}
.opt-text { flex: 1; word-break: break-all; }
.choice-correct { border-color: var(--success); background: #f0fdf4; color: var(--success); }
.choice-correct .opt-letter { background: var(--success); }
.choice-wrong { border-color: var(--error); background: #fef2f2; color: var(--error); }
.choice-wrong .opt-letter { background: var(--error); }
.choice-disabled { opacity: 0.6; cursor: not-allowed; }

.choice-feedback {
  text-align: center;
  padding: 12px;
  border-radius: 10px;
  font-weight: 700;
  margin-top: 12px;
}
.choice-feedback.correct { background: #f0fdf4; color: var(--success); }
.choice-feedback.wrong { background: #fef2f2; color: var(--error); }

.feedback { font-size: 1.2rem; font-weight: 700; text-align: center; padding: 12px; border-radius: 10px; }
.feedback.correct { background: #f0fdf4; color: var(--success); }
.feedback.wrong { background: #fef2f2; color: var(--error); }

.spelling-card { padding: 32px; }
.progress-card { padding: 16px 24px; }

.finish-card { padding: 40px; }
.finish-icon { font-size: 4rem; margin-bottom: 8px; }
.finish-stats { display: flex; justify-content: space-around; }
.finish-stat { text-align: center; }
.finish-num { font-size: 2rem; font-weight: 700; }
.finish-num.correct { color: var(--success); }
.finish-num.wrong { color: var(--error); }

.error-tip {
  background: #fef3c7; color: var(--warning);
  font-size: 0.9rem;
  padding: 12px 20px;
  border-left: 4px solid var(--warning);
}

/* 该词历史错次提示 */
.wrong-flag {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #dc2626;
  font-size: 0.88rem;
  font-weight: 600;
  padding: 8px 12px;
  border-radius: 10px;
}

/* 出词顺序切换 */
.order-switch { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.os-btn {
  border: 1px solid var(--border);
  background: #fff;
  color: var(--text-light);
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}
.os-btn.os-active { background: var(--primary); border-color: var(--primary); color: #fff; }
.os-tip { font-size: 0.8rem; color: var(--text-light); }
.start-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 0.85rem;
  padding: 8px 10px;
  border-radius: 8px;
  background: #eef2ff;
  color: #3730a3;
}
.start-hint-btn { flex-shrink: 0; }
/* 拼写模式：中文释义默认模糊，点击后清晰 */
.cn-blur {
  filter: blur(6px);
  cursor: pointer;
  user-select: none;
  transition: filter 0.2s ease;
}
.cn-blur.revealed { filter: none; cursor: default; }

@media (max-width: 768px) {
  .word-big { font-size: clamp(1.8rem, 9vw, 2.6rem); }
  .choices-grid { grid-template-columns: 1fr; }
  .choice-btn { padding: 14px 16px; min-height: 52px; }
  .flip-card, .flip-card-inner, .flip-card-front, .flip-card-back { min-height: 240px; }
  .flip-card-front, .flip-card-back { padding: 20px; }
  .finish-card { padding: 24px; }
}
</style>
