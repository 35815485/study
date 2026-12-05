// 考核：从题库抽题 + 限时，后端出卷阅卷（挂考核分组 category='exam' 下）
import { Hono } from 'hono';
import { all, first, run, insert } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';

const router = new Hono();

// 洗牌（Fisher-Yates，非加密，够用）
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 校验：题干是否引用存在的题库分组
async function requireQuestionGroup(c) {
  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [c.req.param('id')]);
  if (!group) return { error: '分组不存在' };
  if (group.category !== 'exam') return { error: '该分组不是考核分组' };
  return { group };
}

// 建卷（管理员）：指定抽题数 / 限时
router.post('/groups/:id/exams', requireAuth, requireAdmin, async (c) => {
  const chk = await requireQuestionGroup(c);
  if (chk.error) return c.json({ error: chk.error }, 400);
  const groupId = c.req.param('id');

  const body = await c.req.json().catch(() => ({}));
  const name = String((body && body.name) || '').trim();
  if (!name) return c.json({ error: '卷名不能为空' }, 400);
  const count = Math.max(1, Number(body && body.question_count) || 10);
  const minutes = Math.max(1, Number(body && body.time_limit_minutes) || 15);

  const id = await insert(c.env.DB,
    'INSERT INTO exams (group_id, name, question_count, time_limit_minutes) VALUES (?, ?, ?, ?)',
    [groupId, name, count, minutes]);
  return c.json({ id, name, question_count: count, time_limit_minutes: minutes });
});

// 试卷列表（登录可读）
router.get('/groups/:id/exams', requireAuth, async (c) => {
  const groupId = c.req.param('id');
  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return c.json({ error: '分组不存在' }, 404);

  const rows = await all(c.env.DB,
    'SELECT * FROM exams WHERE group_id = ? ORDER BY id ASC', [groupId]);

  // 附带每个考生最近一次成绩（当前账号）
  const mine = await all(c.env.DB,
    `SELECT e.id AS exam_id, er.score, er.total, er.finished_at
     FROM exam_records er JOIN exams e ON e.id = er.exam_id
     WHERE er.user_id = ?`, [c.get('userId')]);
  const best = new Map();
  mine.forEach(r => {
    const cur = best.get(r.exam_id);
    if (!cur || Number(r.score) > Number(cur.score)) best.set(r.exam_id, r);
  });

  return c.json(rows.map(e => {
    const b = best.get(Number(e.id));
    return {
      ...e,
      question_count: Number(e.question_count) || 0,
      time_limit_minutes: Number(e.time_limit_minutes) || 0,
      my_best_score: b ? Number(b.score) : null,
      my_best_total: b ? Number(b.total) : null,
      my_best_at: b ? b.finished_at : null
    };
  }));
});

// 编辑试卷（管理员）
router.put('/exams/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const exam = await first(c.env.DB, 'SELECT * FROM exams WHERE id = ?', [id]);
  if (!exam) return c.json({ error: '试卷不存在' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const name = String((body && body.name) || '').trim();
  if (!name) return c.json({ error: '卷名不能为空' }, 400);
  const count = Math.max(1, Number(body && body.question_count) || exam.question_count);
  const minutes = Math.max(1, Number(body && body.time_limit_minutes) || exam.time_limit_minutes);

  await run(c.env.DB,
    'UPDATE exams SET name = ?, question_count = ?, time_limit_minutes = ? WHERE id = ?',
    [name, count, minutes, id]);
  return c.json({ ok: true });
});

// 删除试卷（管理员）
router.delete('/exams/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const exam = await first(c.env.DB, 'SELECT * FROM exams WHERE id = ?', [id]);
  if (!exam) return c.json({ error: '试卷不存在' }, 404);
  // 连带删除答卷
  await run(c.env.DB, 'DELETE FROM exam_records WHERE exam_id = ?', [id]);
  await run(c.env.DB, 'DELETE FROM exams WHERE id = ?', [id]);
  return c.json({ ok: true });
});

// 开始考试：后端随机抽题，返回题目（不含答案）
router.post('/exams/:id/start', requireAuth, async (c) => {
  const id = c.req.param('id');
  const exam = await first(c.env.DB, 'SELECT * FROM exams WHERE id = ?', [id]);
  if (!exam) return c.json({ error: '试卷不存在' }, 404);

  // 从该试卷所属考核分组对应的题库分组抽题。
  // 约定：题库分组与考核分组同名同学科同分类？——此处取「同 stage/subject 下 category='question' 的分组」全部题目
  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [exam.group_id]);
  if (!group) return c.json({ error: '试卷分组不存在' }, 404);

  const qGroups = await all(c.env.DB,
    `SELECT id FROM groups WHERE stage = ? AND subject = ? AND category = 'question'`,
    [group.stage, group.subject]);
  const qgIds = qGroups.map(g => g.id);
  if (!qgIds.length) return c.json({ error: '该学科下还没有题库分组' }, 400);

  let pool = [];
  for (const gid of qgIds) {
    const rows = await all(c.env.DB, 'SELECT * FROM questions WHERE group_id = ?', [gid]);
    pool = pool.concat(rows);
  }
  if (!pool.length) return c.json({ error: '题库还没有题目' }, 400);

  const count = Math.min(Number(exam.question_count) || 10, pool.length);
  const picked = shuffle(pool).slice(0, count);

  return c.json({
    exam_id: Number(exam.id),
    name: exam.name,
    time_limit_minutes: Number(exam.time_limit_minutes) || 15,
    questions: picked.map(q => ({
      id: q.id,
      stem: q.stem,
      option_a: q.option_a,
      option_b: q.option_b,
      option_c: q.option_c,
      option_d: q.option_d
    }))
  });
});

// 交卷：后端阅卷判分
router.post('/exams/:id/submit', requireAuth, async (c) => {
  const id = c.req.param('id');
  const exam = await first(c.env.DB, 'SELECT * FROM exams WHERE id = ?', [id]);
  if (!exam) return c.json({ error: '试卷不存在' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const answers = (body && body.answers) || {};
  const startedAt = (body && body.started_at) || null;

  // 取该卷覆盖的题库（与 start 相同逻辑）
  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [exam.group_id]);
  const qGroups = await all(c.env.DB,
    `SELECT id FROM groups WHERE stage = ? AND subject = ? AND category = 'question'`,
    [group.stage, group.subject]);
  const qgIds = qGroups.map(g => g.id);

  let pool = [];
  for (const gid of qgIds) {
    const rows = await all(c.env.DB, 'SELECT * FROM questions WHERE group_id = ?', [gid]);
    pool = pool.concat(rows);
  }
  const qMap = new Map(pool.map(q => [Number(q.id), q]));

  let score = 0;
  let total = 0;
  const detail = [];
  for (const [qidStr, ans] of Object.entries(answers || {})) {
    const q = qMap.get(Number(qidStr));
    if (!q) continue;
    total++;
    const correct = String(ans).trim().toUpperCase() === String(q.answer).trim().toUpperCase();
    if (correct) score++;
    detail.push({
      question_id: Number(qidStr),
      stem: q.stem,
      answer: String(q.answer),
      chosen: String(ans || ''),
      correct,
      explain: q.explain || ''
    });
  }

  const recordId = await insert(c.env.DB,
    'INSERT INTO exam_records (exam_id, user_id, score, total, answers, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, c.get('userId'), score, total, JSON.stringify(answers || {}), startedAt, new Date().toISOString()]);

  return c.json({
    ok: true,
    record_id: recordId,
    score,
    total,
    percent: total ? Math.round((score / total) * 100) : 0,
    detail
  });
});

// 某卷的历史成绩（当前账号）
router.get('/exams/:id/records', requireAuth, async (c) => {
  const id = c.req.param('id');
  const rows = await all(c.env.DB,
    'SELECT id, score, total, started_at, finished_at FROM exam_records WHERE exam_id = ? AND user_id = ? ORDER BY id DESC LIMIT 20',
    [id, c.get('userId')]);
  return c.json(rows);
});

export default router;
