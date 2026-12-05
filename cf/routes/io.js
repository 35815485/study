// 全库导出 / 导入（JSON 备份，仅管理员）
import { Hono } from 'hono';
import { all, batch } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';
import { schedulePhoneticFill } from '../phonetic.js';
import { execCtx } from '../ctx.js';

const router = new Hono();

router.get('/export', requireAuth, requireAdmin, async (c) => {
  const db = c.env.DB;
  try {
    const groups = await all(db, 'SELECT * FROM groups ORDER BY id');
    const words = await all(db, 'SELECT * FROM words ORDER BY group_id, id');
    const records = await all(db, 'SELECT * FROM learning_records WHERE user_id = ?', [c.get('userId')]);

    return c.json({
      version: 2,
      exported_at: new Date().toISOString(),
      groups,
      words,
      learning_records: records
    });
  } catch (e) {
    console.error(e);
    return c.json({ error: '导出失败' }, 500);
  }
});

// 从 JSON 导入（全库替换词库与当前账号的学习记录）
router.post('/import', requireAuth, requireAdmin, async (c) => {
  const data = await c.req.json().catch(() => null);
  if (!data || !Array.isArray(data.groups)) {
    return c.json({ error: '无效的 JSON 文件' }, 400);
  }

  const db = c.env.DB;
  const userId = c.get('userId');

  try {
    // 全库替换：先清空学习记录、进度、单词、分组
    await batch(db, [
      db.prepare('DELETE FROM learning_records'),
      db.prepare('DELETE FROM user_mode_progress'),
      db.prepare('DELETE FROM mode_config'),
      db.prepare('DELETE FROM study_progress'),
      db.prepare('DELETE FROM words'),
      db.prepare('DELETE FROM groups')
    ]);

    // 保留原始 ID，便于学习记录直接对应
    const groupStmts = data.groups.map(g => db.prepare(
      'INSERT INTO groups (id, user_id, name, description, subject, category, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(g.id, userId, g.name, g.description || '',
      g.subject || 'english', g.category || 'vocab',
      g.created_at || new Date().toISOString()));
    await batch(db, groupStmts);

    const wordStmts = (data.words || []).map(w => db.prepare(
      'INSERT INTO words (id, group_id, word, english_def, chinese_def, us_phone, uk_phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(w.id, w.group_id, w.word, w.english_def || '', w.chinese_def || '',
      w.us_phone || '', w.uk_phone || '', w.created_at || new Date().toISOString()));
    await batch(db, wordStmts);

    const recStmts = (data.learning_records || []).map(r => db.prepare(
      `INSERT INTO learning_records
         (user_id, word_id, level, correct_count, wrong_count, last_reviewed, next_review, mastered, mistake_streak)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(userId, r.word_id, r.level || 0, r.correct_count || 0, r.wrong_count || 0,
      r.last_reviewed || null, r.next_review || null, r.mastered || 0, r.mistake_streak || 0));
    await batch(db, recStmts);

    // 导入的词若缺音标，后台补全
    await schedulePhoneticFill(db, execCtx(c), null);

    return c.json({ ok: true, groups: groupStmts.length, words: wordStmts.length });
  } catch (e) {
    console.error(e);
    return c.json({ error: '导入失败: ' + e.message }, 500);
  }
});

export default router;
