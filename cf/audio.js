// 发音音频代理：有道真人录音 → 百度 TTS 兜底，结果写入 Cache API
// 有道只对「单词」有录音，词组/带括号/带句点的条目常常缺音频

const UPSTREAM_TIMEOUT = 8000;
const MIN_AUDIO_BYTES = 500;

function audioCandidates(text) {
  const list = [];
  const push = (s) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    if (t && !list.includes(t)) list.push(t);
  };
  push(text);
  push(text.replace(/[（(][^）)]*[）)]/g, ' '));   // 去括号内容
  push(text.replace(/\./g, ' '));                  // 去句点 a.c. → a c
  push(text.replace(/[（(][^）)]*[）)]/g, ' ').replace(/\./g, ' '));
  return list;
}

async function fetchAudioBuffer(url, timeoutMs = UPSTREAM_TIMEOUT) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://fanyi.baidu.com/'
      }
    });
    if (!resp.ok) return null;
    const buf = await resp.arrayBuffer();
    if (!buf || buf.byteLength < MIN_AUDIO_BYTES) return null;
    return buf;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUpstream(word, accent) {
  const type = accent === 'uk' ? 2 : 1;

  // 1) 有道真人录音（逐个候选尝试）
  for (const c of audioCandidates(word)) {
    const buf = await fetchAudioBuffer(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(c)}&type=${type}`);
    if (buf) return { buf, source: 'youdao' };
  }

  // 2) 百度 TTS 兜底：朗读去掉括号后的整段文本
  const spoken = word.replace(/[（()）]/g, ' ').replace(/\s+/g, ' ').trim();
  const buf = await fetchAudioBuffer(
    `https://fanyi.baidu.com/gettts?lan=en&text=${encodeURIComponent(spoken)}&spd=3&source=web`);
  if (buf) return { buf, source: 'baidu' };

  // 3) 全失败，由前端回落浏览器 TTS
  return null;
}

/**
 * 取音频，先查边缘缓存，再回源
 * @returns {Promise<Response|null>}
 */
export async function getAudioResponse(word, accent) {
  const key = String(word || '').trim();
  if (!key) return null;

  const cacheUrl = `https://audio-cache.internal/${accent}/${encodeURIComponent(key.toLowerCase())}`;
  const cacheKey = new Request(cacheUrl, { method: 'GET' });
  const cache = caches.default;

  try {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  } catch (e) { /* 缓存不可用时直接回源 */ }

  const found = await fetchUpstream(key, accent);
  if (!found) return null;

  const res = new Response(found.buf, {
    headers: {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'public, max-age=2592000',
      'X-Audio-Source': found.source
    }
  });

  try {
    await cache.put(cacheKey, res.clone());
  } catch (e) { /* 写缓存失败不影响返回 */ }

  return res;
}
