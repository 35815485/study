// 发音模块：有道真人音频优先，系统 TTS 静默兜底
// accent: 'us' 美音(type=1) | 'uk' 英音(type=2)

const ACCENT_KEY = 'speech_accent'
const AUDIO_TIMEOUT = 6000

function getSavedAccent() {
  return localStorage.getItem(ACCENT_KEY) || 'us'
}
export function getAccent() { return getSavedAccent() }
export function setAccent(accent) {
  if (accent === 'us' || accent === 'uk') {
    localStorage.setItem(ACCENT_KEY, accent)
    return true
  }
  return false
}

function langOf(accent) {
  return accent === 'uk' ? 'en-GB' : 'en-US'
}

function youdaoUrl(text, accent) {
  const type = accent === 'uk' ? 2 : 1
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=${type}`
}

// ==================== 真人音频 ====================

let _currentAudio = null

function stopAudio() {
  if (!_currentAudio) return
  try { _currentAudio.pause() } catch (e) {}
  try { _currentAudio.removeAttribute('src') } catch (e) {}
  _currentAudio = null
}

/**
 * 播放有道真人音频
 * resolve: { ok, reason }
 * reason: 'timeout' | 'media' | 'NotAllowedError' | 'construct' | 'play-rejected'
 */
function playUrl(url) {
  return new Promise((resolve) => {
    stopAudio()

    let audio
    try {
      audio = new Audio(url)
    } catch (e) {
      return resolve({ ok: false, reason: 'construct' })
    }

    audio.preload = 'auto'
    _currentAudio = audio

    let settled = false
    const finish = (res) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(res)
    }
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), AUDIO_TIMEOUT)

    audio.onplaying = () => finish({ ok: true })
    audio.onended = () => finish({ ok: true })
    audio.onerror = () => finish({ ok: false, reason: 'media' })

    const p = audio.play()
    if (p && typeof p.catch === 'function') {
      p.catch((err) => finish({ ok: false, reason: (err && err.name) || 'play-rejected' }))
    }
  })
}

/**
 * 先走后端同源代理（避免浏览器跨域/外网策略），失败再直连有道
 */
async function playAudio(text, accent) {
  const urls = [
    `/api/audio?word=${encodeURIComponent(text)}&accent=${accent}`,
    youdaoUrl(text, accent)
  ]

  let last = { ok: false, reason: 'unknown' }
  for (const url of urls) {
    const r = await playUrl(url)
    if (r.ok) return r
    last = r
    // 自动播放被拦截时，继续换地址也没意义
    if (r.reason === 'NotAllowedError') return r
  }
  return last
}

// ==================== 系统 TTS 兜底 ====================

let _voices = []
let _voicesReady = false
let _readyPromise = null

function preloadVoices() {
  if (!window.speechSynthesis) return Promise.resolve([])
  if (_voicesReady) return Promise.resolve(_voices)

  if (!_readyPromise) {
    _readyPromise = new Promise((resolve) => {
      let resolved = false
      const tryResolve = () => {
        const v = window.speechSynthesis.getVoices()
        if (v && v.length > 0 && !resolved) {
          resolved = true
          _voices = v
          _voicesReady = true
          resolve(v)
        }
      }
      tryResolve()
      window.speechSynthesis.onvoiceschanged = tryResolve
      setTimeout(() => {
        if (!resolved) {
          const v = window.speechSynthesis.getVoices() || []
          _voices = v
          _voicesReady = true
          resolved = true
          resolve(v)
        }
      }, 2000)
    })
  }
  return _readyPromise
}

function pickVoice(voices, accent) {
  if (!voices || voices.length === 0) return null
  const target = langOf(accent).toLowerCase()
  const exact = voices.filter(v => (v.lang || '').toLowerCase() === target)
  if (exact.length > 0) return exact[0]
  const en = voices.filter(v => (v.lang || '').toLowerCase().startsWith('en'))
  if (en.length > 0) return en[0]
  return null
}

function speakTTS(text, accent, options) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) {
      return resolve({ ok: false, engine: 'tts', error: '浏览器不支持语音合成' })
    }

    // 没有英文 voice 时直接判定失败，避免静默无响应
    const voices = window.speechSynthesis.getVoices() || []
    const enVoices = voices.filter(v => (v.lang || '').toLowerCase().startsWith('en'))
    if (enVoices.length === 0) {
      return resolve({
        ok: false,
        engine: 'tts',
        error: '当前浏览器没有英文语音包，且真人音频加载失败'
      })
    }

    const u = new SpeechSynthesisUtterance(text)
    u.lang = langOf(accent)
    u.rate = options.rate ?? 0.85
    u.pitch = options.pitch ?? 1

    const voice = pickVoice(voices, accent)
    if (voice) u.voice = voice

    let settled = false
    const finish = (res) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(res)
    }
    const timer = setTimeout(() => finish({ ok: true, engine: 'tts', error: null }), 4000)

    u.onstart = () => finish({ ok: true, engine: 'tts', error: null })
    u.onerror = (e) => {
      const err = e.error || 'unknown'
      if (err === 'interrupted' || err === 'canceled') {
        finish({ ok: true, engine: 'tts', error: null })
      } else {
        finish({ ok: false, engine: 'tts', error: err })
      }
    }

    try {
      window.speechSynthesis.cancel()
      setTimeout(() => {
        try { window.speechSynthesis.speak(u) } catch (e) {
          finish({ ok: false, engine: 'tts', error: e.message || String(e) })
        }
      }, 60)
    } catch (e) {
      finish({ ok: false, engine: 'tts', error: e.message || String(e) })
    }
  })
}

// ==================== 对外统一入口 ====================

/**
 * 朗读文本
 * @param {string} text
 * @param {object} options { accent:'us'|'uk', rate, pitch, engine:'auto'|'tts'|'audio' }
 * @returns {Promise<{ok:boolean, engine:'audio'|'tts'|null, error:string|null}>}
 */
export async function speak(text, options = {}) {
  const textStr = text == null ? '' : String(text).trim()
  if (!textStr) return { ok: false, engine: null, error: '文本为空' }

  const accent = options.accent || getSavedAccent()
  const engine = options.engine || 'auto'

  // 1) 真人音频优先
  if (engine === 'auto' || engine === 'audio') {
    const r = await playAudio(textStr, accent)
    if (r.ok) return { ok: true, engine: 'audio', error: null }
    // 自动播放被浏览器拦截：静默返回，不打扰用户
    if (r.reason === 'NotAllowedError') {
      return { ok: false, engine: null, error: null }
    }
  }

  // 2) 系统 TTS 兜底
  if (engine === 'auto' || engine === 'tts') {
    return speakTTS(textStr, accent, options)
  }

  return { ok: false, engine: null, error: '发音失败' }
}

export function stop() {
  stopAudio()
  try { window.speechSynthesis && window.speechSynthesis.cancel() } catch (e) {}
}

export function isSpeechSupported() {
  return typeof window !== 'undefined' && !!window.speechSynthesis
}

export function listVoices() {
  if (!window.speechSynthesis) return []
  return window.speechSynthesis.getVoices()
}

export { preloadVoices }
