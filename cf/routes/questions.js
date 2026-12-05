// 题库：单选题（挂在题库分组 category='question' 下）
// 学生端列表不返回 answer/explain（答案只在作答后由后端判定）
import { Hono } from 'hono';
import { all, first, run, insert, batch } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';

const router = new Hono();

const LETTERS = ['A', 'B', 'C', 'D'];

function parseAnswer(s) {
  return String(s || '').trim().toUpperCase();
}

// 校验题目字段，返回错误信息或 null
function validateQuestion(b) {
  const stem = String((b && b.stem) || '').trim();
  const optionA = String((b && b.option_a) || '').trim();
  const optionB = String((b && b.option_b) || '').trim();
  const optionC = String((b && b.option_c) || '').trim();
  const optionD = String((b && b.option_d) || '').trim();
  const answer = parseAnswer(b && b.answer);
  const explain = String((b && b.explain) || '').trim();

  if (!stem) return { error: '题干不能为空' };
  if (!optionA || !optionB) return { error: '选项 A、B 不能为空' };
  if (!optionC && optionD) return { error: '选项 D 需要先填写选项 C' };
  if (!LETTERS.includes(answer)) return { error: '正确答案必须是 A/B/C/D 之一' };
  if (optionD && answer === 'D') {
    // D 是合法答案
  } else if (!optionC && (answer === 'C' || answer === 'D')) {
    return { error: '正确答案指向了未填写的选项' };
  } else if (optionC && !optionD && answer === 'D') {
    return { error: '正确答案指向了未填写的选项 D' };
  }

  return { stem, option_a: optionA, option_b: optionB, option_c: optionC || null, option_d: optionD || null, answer, explain };
}

// 题目列表（题库是学习工具：返回答案+解析，学生做完立即判分看解析）
// 考核（exam）才是防作弊：start 不返回答案，submit 后端判分
router.get('/groups/:id/questions', requireAuth, async (c) => {
  const groupId = c.req.param('id');
  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return c.json({ error: '分组不存在' }, 404);

  const rows = await all(c.env.DB,
    'SELECT * FROM questions WHERE group_id = ? ORDER BY id ASC', [groupId]);
  return c.json(rows);
});

// 添加题目（管理员）
router.post('/groups/:id/questions', requireAuth, requireAdmin, async (c) => {
  const groupId = c.req.param('id');
  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return c.json({ error: '分组不存在' }, 404);
  if (group.category !== 'question') return c.json({ error: '该分组不是题库分组' }, 400);

  const body = await c.req.json().catch(() => ({}));
  const v = validateQuestion(body);
  if (v.error) return c.json({ error: v.error }, 400);

  const id = await insert(c.env.DB,
    'INSERT INTO questions (group_id, stem, option_a, option_b, option_c, option_d, answer, explain) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [groupId, v.stem, v.option_a, v.option_b, v.option_c, v.option_d, v.answer, v.explain]);
  return c.json({ id, ...v });
});

// 批量导入题目：每行一题，| 分隔（题干|A|B|C|D|答案|解析）
// 例：牛顿第二定律的公式是？|F=ma|F=mg|F=mv|F=ma²|A|F=ma 是牛顿第二定律
router.post('/groups/:id/questions/import', requireAuth, requireAdmin, async (c) => {
  const groupId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const text = body && body.text;

  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return c.json({ error: '分组不存在' }, 404);
  if (group.category !== 'question') return c.json({ error: '该分组不是题库分组' }, 400);
  if (!text) return c.json({ error: '内容不能为空' }, 400);

  const lines = String(text).split(/\r?\n/).filter(l => l.trim());
  const statements = [];
  let failed = 0;
  let skipped = 0;

  // 组内去重：同一题干（忽略大小写、去首尾空格）重复导入时跳过
  const existing = await all(c.env.DB,
    'SELECT LOWER(TRIM(stem)) AS s FROM questions WHERE group_id = ?', [groupId]);
  const seen = new Set(existing.map(r => r.s));

  for (const line of lines) {
    const parts = line.split('|');
    if (parts.length < 3) { failed++; continue; }

    const v = validateQuestion({
      stem: parts[0],
      option_a: parts[1],
      option_b: parts[2],
      option_c: parts[3],
      option_d: parts[4],
      answer: parts[5],
      explain: parts.slice(6).join('|')  // 解析里可能含 |，保留
    });
    if (v.error) { failed++; continue; }

    const key = String(v.stem).toLowerCase();
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);

    statements.push(c.env.DB
      .prepare('INSERT INTO questions (group_id, stem, option_a, option_b, option_c, option_d, answer, explain) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(groupId, v.stem, v.option_a, v.option_b, v.option_c, v.option_d, v.answer, v.explain));
  }

  if (statements.length > 0) await batch(c.env.DB, statements);

  return c.json({ success: statements.length, skipped, failed });
});

// 编辑题目（管理员）
router.put('/questions/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const q = await first(c.env.DB, 'SELECT * FROM questions WHERE id = ?', [id]);
  if (!q) return c.json({ error: '题目不存在' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const v = validateQuestion(body);
  if (v.error) return c.json({ error: v.error }, 400);

  await run(c.env.DB,
    'UPDATE questions SET stem = ?, option_a = ?, option_b = ?, option_c = ?, option_d = ?, answer = ?, explain = ? WHERE id = ?',
    [v.stem, v.option_a, v.option_b, v.option_c, v.option_d, v.answer, v.explain, id]);
  return c.json({ ok: true });
});

// 删除题目（管理员）
router.delete('/questions/:id', requireAuth, requireAdmin, async (c) => {
  const meta = await run(c.env.DB, 'DELETE FROM questions WHERE id = ?', [c.req.param('id')]);
  if (!meta.changes) return c.json({ error: '题目不存在' }, 404);
  return c.json({ ok: true });
});

export default router;
