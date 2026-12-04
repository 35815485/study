<template>
  <div class="rec-row" @click.stop>
    <button v-if="!recording" class="btn btn-ghost btn-sm" @click="start">
      ⏺ 录音
    </button>
    <button v-else class="btn btn-error btn-sm" @click="stop">
      ⏹ 结束 {{ seconds }}s
    </button>

    <button class="btn btn-ghost btn-sm" :disabled="!audioUrl || recording" @click="playMine">
      ▶ 播放
    </button>

    <span v-if="hint" class="rec-hint">{{ hint }}</span>

    <!-- 隐藏的音频元素：必须等有录音地址才渲染，否则 src="" 会把页面当音频加载并报错 -->
    <audio
      v-if="audioUrl"
      ref="audioEl"
      :src="audioUrl"
      preload="metadata"
      class="rec-audio"
      @error="onAudioError"
    ></audio>
  </div>
</template>

<script setup>
import { ref, watch, onBeforeUnmount } from 'vue'

const props = defineProps({
  word: { type: String, default: '' },
  maxSeconds: { type: Number, default: 10 }
})

const recording = ref(false)
const seconds = ref(0)
const audioUrl = ref('')
const hint = ref('')
const audioEl = ref(null)

let recorder = null
let chunks = []
let timer = null

function pickMime() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return ''
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return list.find(t => MediaRecorder.isTypeSupported(t)) || ''
}

async function start() {
  hint.value = ''
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    hint.value = '当前浏览器不支持录音'
    return
  }
  if (!window.MediaRecorder) {
    hint.value = '当前浏览器不支持录音'
    return
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const mime = pickMime()
    // 用局部变量持有，避免 stop() 里置空后 onstop 异步回调访问不到
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
    recorder = rec
    chunks = []

    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data)
    }
    rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop())
      const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' })
      if (blob.size > 0) {
        if (audioUrl.value) URL.revokeObjectURL(audioUrl.value)
        audioUrl.value = URL.createObjectURL(blob)
        // 正常 1 秒语音约 5~15KB，1KB 以下基本是静音或空音轨
        hint.value = blob.size < 1000 ? '没有录到声音，请检查麦克风' : ''
      } else {
        hint.value = '没有录到声音，请重试'
      }
      if (recorder === rec) recorder = null
    }

    rec.start()
    recording.value = true
    seconds.value = 0
    timer = setInterval(() => {
      seconds.value += 1
      if (seconds.value >= props.maxSeconds) stop()
    }, 1000)
  } catch (e) {
    recording.value = false
    if (e && e.name === 'NotAllowedError') {
      hint.value = '麦克风被拒绝，请在浏览器地址栏允许麦克风权限'
    } else if (e && e.name === 'NotFoundError') {
      hint.value = '没有检测到麦克风设备'
    } else {
      hint.value = '录音启动失败: ' + ((e && e.message) || e)
    }
  }
}

function stop() {
  clearInterval(timer)
  timer = null
  recording.value = false
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop()
  }
  // 不在这里置空：onstop 是异步回调，置空会导致拿不到 mimeType
}

function onAudioError() {
  // 没有录音地址时的报错是误报，直接忽略
  if (!audioUrl.value) return
  hint.value = '录音回放失败，请重试'
}

function playMine() {
  const el = audioEl.value
  if (!audioUrl.value || !el) return
  try { el.currentTime = 0 } catch (e) { /* 忽略 */ }
  el.play().catch(() => { hint.value = '播放失败，请重试' })
}

function reset() {
  if (audioUrl.value) URL.revokeObjectURL(audioUrl.value)
  audioUrl.value = ''
  hint.value = ''
  seconds.value = 0
}

// 切换单词时清空上一段录音
watch(() => props.word, () => {
  if (recording.value) stop()
  reset()
})

onBeforeUnmount(() => {
  if (recording.value) stop()
  const el = audioEl.value
  if (el) { try { el.pause() } catch (e) {} }
  if (audioUrl.value) URL.revokeObjectURL(audioUrl.value)
})
</script>

<style scoped>
.rec-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.rec-hint {
  font-size: 0.85rem;
  color: #fbbf24;
}
.rec-row .btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.rec-audio { display: none; }
</style>
