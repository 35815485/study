// 音标查询 / 批量补全 / 发音音频代理
import { Hono } from 'hono';
import { run } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';
import { fetchPhonetic, fillPhoneticBatch, countMissingPhonetic } from '../phonetic.js';
import { getAudioResponse } from '../audio.js';

const router = new Hono();

// 查询单个单词的音标（美式/英式）
router.get('/phonetic', requireAuth, async (c) => {
  const word = String(c.req.query('word') || '').trim();
  if (!word) return c.json({ error: '缺少 word 参数' }, 400);

  // force=1：复习/答题时实时补全，忽略后台补全的失败上限
  const force = c.req.query('force') === '1';
  const p = await fetchPhonetic(word, force);
  // 顺手写入数据库，后续加载无需再查
  if (p.us || p.uk) {
    try {
      await run(c.env.DB,
        'UPDATE words SET us_phone = ?, uk_phone = ? WHERE LOWER(word) = ?',
        [p.us || '', p.uk || '', word.toLowerCase()]);
    } catch (e) { /* 忽略写库失败 */ }
  }
  return c.json(p);
});

// 管理员手动触发：分批补全缺音标的词（前端循环调用直到 pending 为 0）
router.post('/phonetics/fill', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const limit = Math.min(30, Math.max(1, Number(body && body.limit) || 20));

  const before = await countMissingPhonetic(c.env.DB);
  const { filled } = await fillPhoneticBatch(c.env.DB, limit);
  const pending = await countMissingPhonetic(c.env.DB);

  return c.json({ ok: true, filled, before, pending });
});

// 发音音频代理（绕开浏览器跨域 / 外网访问限制）
router.get('/audio', async (c) => {
  const word = String(c.req.query('word') || '').trim();
  const accent = c.req.query('accent') === 'uk' ? 'uk' : 'us';

  if (!word) return c.json({ error: '缺少 word 参数' }, 400);
  if (word.length > 80) return c.json({ error: 'word 过长' }, 400);

  const res = await getAudioResponse(word, accent);
  // 全失败：前端会回落到浏览器 TTS
  if (!res) return c.json({ error: '该词暂无可用音频' }, 404);
  return res;
});

export default router;
