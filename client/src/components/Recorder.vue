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

    <!-- 诊断区：录音数据大小 / 实测时长 / 原生播放条 -->
    <div v-if="audioUrl" class="rec-debug">
      <span class="rec-debug-text">数据 {{ sizeText }} · 时长 {{ durationText }}</span>
      <audio
        ref="audioEl"
        :src="audioUrl"
        controls
        preload="metadata"
        class="rec-audio"
        @loadedmetadata="onMeta"
        @durationchange="onMeta"
        @error="onAudioError"
      ></audio>
    </div>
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

// 诊断信息
const audioEl = ref(null)
const blobBytes = ref(0)
const duration = ref(null)
const mimeUsed = ref('')

const sizeText = ref('-')
const durationText = ref('-')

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
    mimeUsed.value = rec.mimeType || mime || 'audio/webm'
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
        blobBytes.value = blob.size
        sizeText.value = formatBytes(blob.size)
        duration.value = null
        durationText.value = '读取中…'
        // 正常 1 秒语音约 5~15KB；小于 2KB 基本只有容器头，说明没采到声音
        hint.value = blob.size < 2000
          ? `录音数据仅 ${blob.size} 字节，可能没有采到声音`
          : ''
      } else {
        sizeText.value = '0 B'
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

function formatBytes(n) {
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
  return n + ' B'
}

function onMeta() {
  const el = audioEl.value
  if (!el) return
  const d = el.duration
  duration.value = Number.isFinite(d) ? d : null
  durationText.value = Number.isFinite(d) ? d.toFixed(1) + 's' : '未知'
}

function onAudioError() {
  const err = audioEl.value && audioEl.value.error
  const code = err ? err.code : '?'
  hint.value = `音频解码失败（code ${code}，格式 ${mimeUsed.value}）`
}

function playMine() {
  const el = audioEl.value
  if (!audioUrl.value || !el) return
  try { el.currentTime = 0 } catch (e) { /* 忽略 */ }
  el.play().catch((e) => {
    hint.value = '播放失败: ' + ((e && (e.name || e.message)) || e)
  })
}

function reset() {
  if (audioUrl.value) URL.revokeObjectURL(audioUrl.value)
  audioUrl.value = ''
  hint.value = ''
  seconds.value = 0
  blobBytes.value = 0
  duration.value = null
  sizeText.value = '-'
  durationText.value = '-'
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
.rec-debug {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
}
.rec-debug-text {
  font-size: 0.78rem;
  color: rgba(255, 255, 255, 0.85);
}
.rec-audio {
  width: 100%;
  height: 34px;
}
</style>
