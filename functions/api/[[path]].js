// Cloudflare Pages Functions 入口：/api/* 全部交给 Hono
import { Hono } from 'hono';
import { ensureSchema } from '../../cf/schema.js';
import account from '../../cf/routes/account.js';
import groups from '../../cf/routes/groups.js';
import subjects from '../../cf/routes/subjects.js';
import review from '../../cf/routes/review.js';
import io from '../../cf/routes/io.js';
import media from '../../cf/routes/media.js';
import questions from '../../cf/routes/questions.js';
import exams from '../../cf/routes/exams.js';

const app = new Hono();

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: '服务器错误' }, 500);
});

// 健康检查不依赖数据库，放在中间件之前
app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));

// 首次访问兜底建表
app.use('/api/*', async (c, next) => {
  await ensureSchema(c.env.DB);
  await next();
});

app.route('/api', account);
app.route('/api', groups);
app.route('/api', subjects);
app.route('/api', review);
app.route('/api', io);
app.route('/api', media);
app.route('/api', questions);
app.route('/api', exams);

app.all('/api/*', (c) => c.json({ error: 'API not found' }, 404));

export const onRequest = (context) => app.fetch(context.request, context.env, context);
