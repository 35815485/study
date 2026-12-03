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
    <button v-if="audioUrl && !recording" class="btn btn-ghost btn-sm" @click="reset">
      🔄 重录
    </button>

    <span v-if="hint" class="rec-hint">{{ hint }}</span>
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

let recorder = null
let chunks = []
let timer = null
let myAudio = null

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
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
      if (blob.size > 0) {
        if (audioUrl.value) URL.revokeObjectURL(audioUrl.value)
        audioUrl.value = URL.createObjectURL(blob)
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

function playMine() {
  if (!audioUrl.value) return
  if (myAudio) {
    try { myAudio.pause() } catch (e) { /* 忽略 */ }
  }
  myAudio = new Audio(audioUrl.value)
  myAudio.play().catch(() => { hint.value = '播放失败，请重试' })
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
  if (myAudio) { try { myAudio.pause() } catch (e) {} }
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
</style>
