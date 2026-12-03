// 账号：注册 / 登录 / 当前用户 / 用户管理
import { Hono } from 'hono';
import { all, first, insert, run } from '../db.js';
import { hashPassword, verifyPassword, signToken, requireAuth, requireAdmin } from '../auth.js';

const router = new Hono();

router.post('/register', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = body && body.username;
  const password = body && body.password;

  if (!username || !password) return c.json({ error: '用户名和密码不能为空' }, 400);
  if (username.length < 2 || username.length > 20) return c.json({ error: '用户名长度应在 2-20 之间' }, 400);
  if (password.length < 4) return c.json({ error: '密码至少 4 位' }, 400);

  try {
    const hash = await hashPassword(c.env, password);
    // 库中还没有任何管理员时，第一个注册者自动成为管理员
    const adminCount = await first(c.env.DB, "SELECT COUNT(*) as c FROM users WHERE role = 'admin'");
    const role = (!adminCount || adminCount.c === 0) ? 'admin' : 'user';
    const id = await insert(c.env.DB,
      'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
      [username, hash, role]);
    const token = await signToken(c.env, id);
    return c.json({ token, userId: id, username, role });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return c.json({ error: '用户名已存在' }, 400);
    console.error(e);
    return c.json({ error: '注册失败' }, 500);
  }
});

router.post('/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = body && body.username;
  const password = body && body.password;
  if (!username || !password) return c.json({ error: '用户名和密码不能为空' }, 400);

  try {
    const row = await first(c.env.DB, 'SELECT * FROM users WHERE username = ?', [username]);
    if (!row) return c.json({ error: '用户名或密码错误' }, 401);
    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) return c.json({ error: '用户名或密码错误' }, 401);
    const token = await signToken(c.env, row.id);
    return c.json({ token, userId: row.id, username: row.username, role: row.role || 'user' });
  } catch (e) {
    console.error(e);
    return c.json({ error: '登录失败' }, 500);
  }
});

router.get('/me', requireAuth, async (c) => {
  const u = await first(c.env.DB,
    'SELECT id, username, role, created_at FROM users WHERE id = ?', [c.get('userId')]);
  if (!u) return c.json({ error: '用户不存在' }, 401);
  return c.json(u);
});

router.get('/users', requireAuth, requireAdmin, async (c) => {
  const users = await all(c.env.DB, 'SELECT id, username, role, created_at FROM users ORDER BY id ASC');
  return c.json(users);
});

router.post('/users/:id/role', requireAuth, requireAdmin, async (c) => {
  const targetId = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const role = body && body.role;
  if (!['admin', 'user'].includes(role)) return c.json({ error: '角色只能是 admin 或 user' }, 400);

  const target = await first(c.env.DB, 'SELECT id, username, role FROM users WHERE id = ?', [targetId]);
  if (!target) return c.json({ error: '用户不存在' }, 404);

  if (target.role === 'admin' && role === 'user') {
    const admins = await first(c.env.DB, "SELECT COUNT(*) as c FROM users WHERE role = 'admin'");
    if (!admins || admins.c <= 1) return c.json({ error: '至少要保留一个管理员' }, 400);
  }

  await run(c.env.DB, 'UPDATE users SET role = ? WHERE id = ?', [role, targetId]);
  return c.json({ ok: true, id: targetId, role });
});

export default router;
