// 学习/复习：错词本、待复习、提交结果、重置、统计
import { Hono } from 'hono';
import { all, first, run } from '../db.js';
import { requireAuth } from '../auth.js';
import { getNextReviewTime, updateLevel } from '../srs.js';

const router = new Hono();

// 错词本：错过、未掌握、且连续答对不足 3 次的词
router.get('/mistakes', requireAuth, async (c) => {
  const rows = await all(c.env.DB, `
    SELECT w.id AS id, w.word, w.english_def, w.chinese_def, w.group_id,
           w.us_phone, w.uk_phone,
           g.name AS group_name,
           lr.level, lr.wrong_count, lr.correct_count, lr.last_reviewed,
           COALESCE(lr.mistake_streak, 0) AS mistake_streak
    FROM words w
    JOIN groups g ON g.id = w.group_id
    JOIN learning_records lr ON lr.word_id = w.id AND lr.user_id = ?
    WHERE lr.wrong_count > 0
      AND COALESCE(lr.mastered, 0) = 0
      AND COALESCE(lr.mistake_streak, 0) < 3
    ORDER BY lr.wrong_count DESC, lr.last_reviewed DESC
  `, [c.get('userId')]);
  return c.json(rows);
});

// 待复习：共享词库中、该用户未掌握的词（含从未学过的词）
router.get('/review/due', requireAuth, async (c) => {
  const now = new Date().toISOString();
  const rows = await all(c.env.DB, `
    SELECT w.id AS id, w.word, w.english_def, w.chinese_def, w.group_id,
           w.us_phone, w.uk_phone,
           g.name AS group_name,
           COALESCE(lr.level, 0) AS level,
           COALESCE(lr.correct_count, 0) AS correct_count,
           COALESCE(lr.wrong_count, 0) AS wrong_count,
           lr.last_reviewed, lr.next_review,
           COALESCE(lr.mastered, 0) AS mastered
    FROM words w
    JOIN groups g ON g.id = w.group_id
    LEFT JOIN learning_records lr ON lr.word_id = w.id AND lr.user_id = ?
    WHERE COALESCE(lr.mastered, 0) = 0
      AND (lr.next_review IS NULL OR lr.next_review <= ?)
    ORDER BY (lr.next_review IS NULL) DESC, lr.next_review ASC
  `, [c.get('userId'), now]);
  return c.json(rows);
});

router.post('/review/submit', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const wordId = body && body.wordId;
  const isCorrect = body && body.isCorrect;
  if (typeof isCorrect !== 'boolean') return c.json({ error: 'isCorrect 必须是 true 或 false' }, 400);

  const word = await first(c.env.DB, 'SELECT id FROM words WHERE id = ?', [wordId]);
  if (!word) return c.json({ error: '单词不存在' }, 404);

  const userId = c.get('userId');
  // 首次学习该词时自动建记录
  let row = await first(c.env.DB,
    'SELECT * FROM learning_records WHERE user_id = ? AND word_id = ?', [userId, wordId]);
  if (!row) {
    await run(c.env.DB,
      'INSERT OR IGNORE INTO learning_records (user_id, word_id, level) VALUES (?, ?, 0)',
      [userId, wordId]);
    row = await first(c.env.DB,
      'SELECT * FROM learning_records WHERE user_id = ? AND word_id = ?', [userId, wordId]);
  }

  const newLevel = updateLevel(row.level || 0, isCorrect);
  const mastered = newLevel >= 8 ? 1 : 0;
  const nextReview = getNextReviewTime(newLevel);
  const now = new Date().toISOString();
  // 错词本移出规则：连续答对 3 次
  const newStreak = isCorrect ? (row.mistake_streak || 0) + 1 : 0;

  await run(c.env.DB, `
    UPDATE learning_records
    SET level = ?,
        correct_count = correct_count + ?,
        wrong_count = wrong_count + ?,
        mistake_streak = ?,
        last_reviewed = ?,
        next_review = ?,
        mastered = ?
    WHERE user_id = ? AND word_id = ?
  `, [newLevel, isCorrect ? 1 : 0, isCorrect ? 0 : 1, newStreak, now, nextReview, mastered, userId, wordId]);

  return c.json({ level: newLevel, nextReview, mastered, mistakeStreak: newStreak });
});

router.post('/review/reset/:wordId', requireAuth, async (c) => {
  await run(c.env.DB, `
    UPDATE learning_records
    SET level = 0, correct_count = 0, wrong_count = 0,
        last_reviewed = NULL, next_review = NULL, mastered = 0
    WHERE user_id = ? AND word_id = ?
  `, [c.get('userId'), c.req.param('wordId')]);
  return c.json({ ok: true });
});

router.get('/stats', requireAuth, async (c) => {
  const now = new Date().toISOString();
  const userId = c.get('userId');

  // 总词量来自共享词库；掌握/对错来自本账号的学习记录
  const totals = await first(c.env.DB, 'SELECT COUNT(*) as c FROM words') || { c: 0 };
  const records = await first(c.env.DB, `
    SELECT
      COALESCE(SUM(CASE WHEN mastered = 1 THEN 1 ELSE 0 END), 0) as masteredWords,
      COALESCE(SUM(correct_count), 0) as totalCorrect,
      COALESCE(SUM(wrong_count), 0) as totalWrong
    FROM learning_records WHERE user_id = ?
  `, [userId]) || {};
  const due = await first(c.env.DB, `
    SELECT COUNT(*) as c
    FROM words w
    LEFT JOIN learning_records lr ON lr.word_id = w.id AND lr.user_id = ?
    WHERE COALESCE(lr.mastered, 0) = 0
      AND (lr.next_review IS NULL OR lr.next_review <= ?)
  `, [userId, now]) || { c: 0 };
  const mistakes = await first(c.env.DB, `
    SELECT COUNT(*) as c FROM learning_records
    WHERE user_id = ?
      AND wrong_count > 0
      AND COALESCE(mastered, 0) = 0
      AND COALESCE(mistake_streak, 0) < 3
  `, [userId]) || { c: 0 };

  const stats = {
    totalWords: totals.c || 0,
    masteredWords: records.masteredWords || 0,
    totalCorrect: records.totalCorrect || 0,
    totalWrong: records.totalWrong || 0,
    dueWords: due.c || 0,
    mistakeWords: mistakes.c || 0
  };

  const accuracy = (stats.totalCorrect + stats.totalWrong) > 0
    ? Math.round(stats.totalCorrect / (stats.totalCorrect + stats.totalWrong) * 100)
    : 0;

  return c.json({ ...stats, accuracy });
});

export default router;
