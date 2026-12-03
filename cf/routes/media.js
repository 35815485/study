// 音标查询 / 批量补全 / 发音音频代理
import { Hono } from 'hono';
import { all, run } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';
import { fetchPhonetic, schedulePhoneticFill } from '../phonetic.js';
import { getAudioResponse } from '../audio.js';
import { execCtx } from '../ctx.js';

const router = new Hono();

// 查询单个单词的音标（美式/英式）
router.get('/phonetic', requireAuth, async (c) => {
  const word = String(c.req.query('word') || '').trim();
  if (!word) return c.json({ error: '缺少 word 参数' }, 400);

  const p = await fetchPhonetic(word);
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

// 管理员手动触发：为缺音标的词补全
router.post('/phonetics/fill', requireAuth, requireAdmin, async (c) => {
  const rows = await all(c.env.DB,
    "SELECT id, word FROM words WHERE us_phone IS NULL OR us_phone = ''");
  await schedulePhoneticFill(c.env.DB, execCtx(c), null);
  return c.json({ ok: true, pending: rows.length });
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
