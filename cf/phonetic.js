// 音标：有道词典 jsonapi + 词组合成 + 失败退避重试
// Pages Functions 没有定时任务，改为「请求触发 + waitUntil 后台补」
import { all, first, batch, run } from './db.js';

const cache = new Map();     // word(lower) -> { us, uk }
const retry = new Map();     // word(lower) -> { count, nextAt }
const filling = new Set();   // 正在补全的 word(lower)
const forceAt = new Map();   // word(lower) -> 上次强制查询时间戳

const MAX_RETRY = 4;
const CONCURRENCY = 4;
const FILL_PER_REQUEST = 6;  // 每次请求最多补 6 个，避免超出子请求上限
const FORCE_COOLDOWN = 5 * 60 * 1000; // 实时强制补全：同一词 5 分钟内只强查一次

function canRetry(key) {
  const r = retry.get(key);
  if (!r) return true;
  if (r.count >= MAX_RETRY) return false;
  return Date.now() >= r.nextAt;
}

function markFail(key) {
  const r = retry.get(key) || { count: 0, nextAt: 0 };
  r.count += 1;
  // 退避：3 分钟起逐次翻倍，最长 30 分钟
  r.nextAt = Date.now() + Math.min(30 * 60 * 1000, 3 * 60 * 1000 * Math.pow(2, r.count - 1));
  retry.set(key, r);
}

// 词组分词：去括号、去标点，按空格/连字符切分
function tokenizePhrase(text) {
  return String(text || '')
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/[^A-Za-z\- ]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length >= 2);
}

async function queryYoudao(key) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(key)}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    if (!resp.ok) return { us: '', uk: '' };
    const data = await resp.json();
    const entry = data && data.ec && Array.isArray(data.ec.word) ? data.ec.word[0] : null;
    return {
      us: (entry && (entry.usphone || entry.phone)) || '',
      uk: (entry && entry.ukphone) || ''
    };
  } catch (e) {
    return { us: '', uk: '' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 查询音标
 * 1) 有道返回整词/整词组音标
 * 2) 词组查不到时逐词查再拼接（zero error → /ˈzɪəroʊ/ + /ˈerər/）
 * 3) 失败按退避策略重试，不永久拉黑
 * force=true：用户正在复习该词时的实时补全，忽略失败上限，但 5 分钟内同一词只强查一次
 */
export async function fetchPhonetic(word, force = false) {
  const key = String(word || '').trim().toLowerCase();
  if (!key) return { us: '', uk: '' };
  if (cache.has(key)) return cache.get(key);

  if (force) {
    const last = forceAt.get(key) || 0;
    if (Date.now() - last < FORCE_COOLDOWN) return { us: '', uk: '' };
    forceAt.set(key, Date.now());
  } else if (!canRetry(key)) {
    return { us: '', uk: '' };
  }

  const direct = await queryYoudao(key);
  if (direct.us || direct.uk) {
    cache.set(key, direct);
    retry.delete(key);
    return direct;
  }

  const tokens = tokenizePhrase(key);
  if (tokens.length >= 2) {
    const usParts = [];
    const ukParts = [];
    for (const t of tokens) {
      const p = await fetchPhonetic(t, force);
      if (p.us) usParts.push(p.us);
      if (p.uk) ukParts.push(p.uk);
    }
    const need = Math.ceil(tokens.length / 2);
    if (usParts.length >= need || ukParts.length >= need) {
      const composed = { us: usParts.join(' '), uk: ukParts.join(' ') };
      cache.set(key, composed);
      retry.delete(key);
      return composed;
    }
  }

  markFail(key);
  return { us: '', uk: '' };
}

async function fillWords(db, words) {
  const queue = [...words];
  const updates = [];
  const worker = async () => {
    while (queue.length > 0) {
      const w = queue.shift();
      const p = await fetchPhonetic(w.word);
      if (p.us || p.uk) {
        updates.push(
          db.prepare('UPDATE words SET us_phone = ?, uk_phone = ? WHERE id = ?')
            .bind(p.us || '', p.uk || '', w.id)
        );
      }
    }
  };
  const size = Math.min(CONCURRENCY, queue.length);
  await Promise.all(Array.from({ length: size }, () => worker()));
  if (updates.length > 0) await batch(db, updates);
}

// 单个新词的音标补全（新增/改词时调用）
export function fillPhoneticForWord(db, ctx, id, word) {
  const key = String(word || '').toLowerCase();
  if (!key || filling.has(key)) return;
  filling.add(key);

  const job = (async () => {
    const p = await fetchPhonetic(word);
    if (p.us || p.uk) {
      await run(db, 'UPDATE words SET us_phone = ?, uk_phone = ? WHERE id = ?',
        [p.us || '', p.uk || '', id]);
    }
  })().catch(() => {}).finally(() => filling.delete(key));

  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(job);
  else return job;
}

// 统计还缺美式音标的词数（UK 有但 US 空也算缺，便于界面进度收敛）
export async function countMissingPhonetic(db) {
  const r = await first(db,
    "SELECT COUNT(*) as c FROM words WHERE us_phone IS NULL OR us_phone = ''");
  return r ? Number(r.c) || 0 : 0;
}

/**
 * 同步补全一批（最多 limit 个），返回补到的音标，供调用方直接合并进响应
 * 用于「首屏阻塞补 6 个」和「按钮分批循环」
 */
export async function fillPhoneticBatch(db, limit = 6) {
  const rows = await all(db,
    "SELECT id, word FROM words WHERE us_phone IS NULL OR us_phone = '' LIMIT ?",
    [limit]);

  const targets = rows.filter(w => w.word && !filling.has(String(w.word).toLowerCase()));
  if (targets.length === 0) return { filled: 0, results: [] };

  targets.forEach(w => filling.add(String(w.word).toLowerCase()));

  const results = [];
  const updates = [];
  try {
    const queue = [...targets];
    const worker = async () => {
      while (queue.length > 0) {
        const w = queue.shift();
        const p = await fetchPhonetic(w.word);
        if (p.us || p.uk) {
          results.push({ id: w.id, us: p.us || '', uk: p.uk || '' });
          updates.push(
            db.prepare('UPDATE words SET us_phone = ?, uk_phone = ? WHERE id = ?')
              .bind(p.us || '', p.uk || '', w.id)
          );
        }
      }
    };
    const size = Math.min(CONCURRENCY, queue.length);
    await Promise.all(Array.from({ length: size }, () => worker()));
    if (updates.length > 0) await batch(db, updates);
  } finally {
    targets.forEach(w => filling.delete(String(w.word).toLowerCase()));
  }

  return { filled: results.length, results };
}

// 找出缺音标的词，交给 waitUntil 后台补全（不阻塞本次响应）
export async function schedulePhoneticFill(db, ctx, groupId) {
  try {
    const rows = groupId
      ? await all(db,
        "SELECT id, word FROM words WHERE group_id = ? AND (us_phone IS NULL OR us_phone = '') LIMIT ?",
        [groupId, FILL_PER_REQUEST])
      : await all(db,
        "SELECT id, word FROM words WHERE us_phone IS NULL OR us_phone = '' LIMIT ?",
        [FILL_PER_REQUEST]);

    const targets = rows.filter(w => w.word && !filling.has(String(w.word).toLowerCase()));
    if (targets.length === 0) return;

    targets.forEach(w => filling.add(String(w.word).toLowerCase()));
    const job = fillWords(db, targets)
      .catch(() => {})
      .finally(() => targets.forEach(w => filling.delete(String(w.word).toLowerCase())));

    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(job);
    else await job;
  } catch (e) {
    // 音标补全是增强能力，失败不影响主流程
  }
}
