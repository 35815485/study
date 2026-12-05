// 阶段与学科：后台自定义配置（登录可读，管理员增删改）
import { Hono } from 'hono';
import { all, first, run, insert } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';

const router = new Hono();

// ============== 阶段 ==============

// 阶段列表（登录可读）
router.get('/stages', requireAuth, async (c) => {
  const stages = await all(c.env.DB, 'SELECT * FROM stages ORDER BY sort ASC, id ASC');
  return c.json(stages);
});

// 新建阶段（管理员）
router.post('/stages', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = String((body && body.key) || '').trim();
  const name = String((body && body.name) || '').trim();
  if (!key || !name) return c.json({ error: '阶段 key 和名称不能为空' }, 400);
  if (!/^[a-z0-9-]+$/.test(key)) return c.json({ error: 'key 只能用小写字母、数字和连字符' }, 400);

  const dup = await first(c.env.DB, 'SELECT id FROM stages WHERE key = ?', [key]);
  if (dup) return c.json({ error: '阶段 key 已存在' }, 400);

  const id = await insert(c.env.DB,
    'INSERT INTO stages (key, name, icon, sort) VALUES (?, ?, ?, ?)',
    [key, name, (body && body.icon) || '🎓', Number(body && body.sort) || 0]);
  return c.json({ id, key, name });
});

// 编辑阶段（管理员）
router.put('/stages/:id', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = c.req.param('id');
  const name = String((body && body.name) || '').trim();
  if (!name) return c.json({ error: '名称不能为空' }, 400);

  const meta = await run(c.env.DB,
    'UPDATE stages SET name = ?, icon = COALESCE(?, icon), sort = COALESCE(?, sort) WHERE id = ?',
    [name, (body && body.icon) || null,
      body && body.sort != null ? Number(body.sort) : null, id]);
  if (!meta.changes) return c.json({ error: '阶段不存在' }, 404);
  return c.json({ ok: true });
});

// 删除阶段（管理员）：有子学科则拒绝
router.delete('/stages/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const stage = await first(c.env.DB, 'SELECT * FROM stages WHERE id = ?', [id]);
  if (!stage) return c.json({ error: '阶段不存在' }, 404);

  const cnt = await first(c.env.DB, 'SELECT COUNT(*) AS c FROM subjects WHERE stage_key = ?', [stage.key]);
  if (cnt && Number(cnt.c) > 0) {
    return c.json({ error: `该阶段下还有 ${cnt.c} 个学科，请先清空学科再删除` }, 400);
  }
  await run(c.env.DB, 'DELETE FROM stages WHERE id = ?', [id]);
  return c.json({ ok: true });
});

// ============== 学科 ==============

// 学科列表（可只查某阶段；登录可读）
router.get('/subjects', requireAuth, async (c) => {
  const stage = c.req.query('stage');
  const where = [];
  const params = [];
  if (stage) { where.push('stage_key = ?'); params.push(stage); }
  const rows = await all(c.env.DB,
    `SELECT * FROM subjects ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY stage_key, sort ASC, id ASC`,
    params);
  return c.json(rows);
});

// 新建学科（管理员）
router.post('/subjects', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const stageKey = String((body && body.stage_key) || '').trim();
  const key = String((body && body.key) || '').trim();
  const name = String((body && body.name) || '').trim();
  if (!stageKey || !key || !name) return c.json({ error: '阶段、学科 key 和名称不能为空' }, 400);
  if (!/^[a-z0-9-]+$/.test(key)) return c.json({ error: 'key 只能用小写字母、数字和连字符' }, 400);

  const stage = await first(c.env.DB, 'SELECT id FROM stages WHERE key = ?', [stageKey]);
  if (!stage) return c.json({ error: '阶段不存在' }, 400);

  const dup = await first(c.env.DB,
    'SELECT id FROM subjects WHERE stage_key = ? AND key = ?', [stageKey, key]);
  if (dup) return c.json({ error: '该阶段下已存在此学科 key' }, 400);

  const id = await insert(c.env.DB,
    'INSERT INTO subjects (stage_key, key, name, icon, sort, syllabus_code) VALUES (?, ?, ?, ?, ?, ?)',
    [stageKey, key, name, (body && body.icon) || '📘', Number(body && body.sort) || 0,
      String((body && body.syllabus_code) || '').trim()]);
  return c.json({ id, stage_key: stageKey, key, name, syllabus_code: String((body && body.syllabus_code) || '') });
});

// 编辑学科（管理员）
router.put('/subjects/:id', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = c.req.param('id');
  const name = String((body && body.name) || '').trim();
  if (!name) return c.json({ error: '名称不能为空' }, 400);

  const meta = await run(c.env.DB,
    'UPDATE subjects SET name = ?, icon = COALESCE(?, icon), sort = COALESCE(?, sort), syllabus_code = ? WHERE id = ?',
    [name, (body && body.icon) || null,
      body && body.sort != null ? Number(body.sort) : null,
      String((body && body.syllabus_code) || '').trim(), id]);
  if (!meta.changes) return c.json({ error: '学科不存在' }, 404);
  return c.json({ ok: true });
});

// 删除学科（管理员）：有分组则拒绝
router.delete('/subjects/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const subj = await first(c.env.DB, 'SELECT * FROM subjects WHERE id = ?', [id]);
  if (!subj) return c.json({ error: '学科不存在' }, 404);

  const cnt = await first(c.env.DB,
    'SELECT COUNT(*) AS c FROM groups WHERE stage = ? AND subject = ?', [subj.stage_key, subj.key]);
  if (cnt && Number(cnt.c) > 0) {
    return c.json({ error: `该学科下还有 ${cnt.c} 个分组，请先清空分组再删除` }, 400);
  }
  await run(c.env.DB, 'DELETE FROM subjects WHERE id = ?', [id]);
  return c.json({ ok: true });
});

export default router;
