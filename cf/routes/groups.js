// 词汇组与单词：增删改查、批量导入
import { Hono } from 'hono';
import { all, first, insert, run, batch } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';
import { schedulePhoneticFill, fillPhoneticForWord, fillPhoneticBatch } from '../phonetic.js';
import { execCtx } from '../ctx.js';

const router = new Hono();

// ============== 词汇组 ==============

// 词库共享：所有登录用户看到同一份分组
router.get('/groups', requireAuth, async (c) => {
  const stage = c.req.query('stage');
  const subject = c.req.query('subject');
  const category = c.req.query('category');
  const where = [];
  const params = [];
  if (stage) { where.push('g.stage = ?'); params.push(stage); }
  if (subject) { where.push('g.subject = ?'); params.push(subject); }
  if (category) { where.push('g.category = ?'); params.push(category); }

  const groups = await all(c.env.DB, `
    SELECT g.*, COUNT(w.id) as word_count
    FROM groups g
    LEFT JOIN words w ON w.group_id = g.id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    GROUP BY g.id
    ORDER BY g.created_at DESC
  `, params);
  return c.json(groups);
});

router.post('/groups', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = body && body.name;
  const description = body && body.description;
  const stage = (body && body.stage) || 'igcse';
  const subject = (body && body.subject) || 'igcse';
  const category = (body && body.category) || 'vocab';
  if (!name) return c.json({ error: '分组名称不能为空' }, 400);

  const id = await insert(c.env.DB,
    'INSERT INTO groups (user_id, name, description, stage, subject, category) VALUES (?, ?, ?, ?, ?, ?)',
    [c.get('userId'), name, description || '', stage, subject, category]);
  return c.json({ id, name, description, stage, subject, category });
});

router.delete('/groups/:id', requireAuth, requireAdmin, async (c) => {
  const meta = await run(c.env.DB, 'DELETE FROM groups WHERE id = ?', [c.req.param('id')]);
  if (!meta.changes) return c.json({ error: '分组不存在' }, 404);
  return c.json({ ok: true });
});

router.put('/groups/:id', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = body && body.name;
  const description = body && body.description;
  const stage = body && body.stage;
  const subject = body && body.subject;
  const category = body && body.category;

  const meta = stage || subject || category
    ? await run(c.env.DB,
      'UPDATE groups SET name = ?, description = ?, stage = COALESCE(?, stage), subject = COALESCE(?, subject), category = COALESCE(?, category) WHERE id = ?',
      [name, description || '', stage || null, subject || null, category || null, c.req.param('id')])
    : await run(c.env.DB,
      'UPDATE groups SET name = ?, description = ? WHERE id = ?',
      [name, description || '', c.req.param('id')]);

  if (!meta.changes) return c.json({ error: '分组不存在' }, 404);
  return c.json({ ok: true });
});

// ============== 出词顺序与续学进度（按用户 + 分组各存一份） ==============

router.get('/groups/:id/progress', requireAuth, async (c) => {
  const row = await first(c.env.DB,
    'SELECT order_mode, last_word_id FROM study_progress WHERE user_id = ? AND group_id = ?',
    [c.get('userId'), c.req.param('id')]);

  return c.json({
    order_mode: row && row.order_mode === 'order' ? 'order' : 'random',
    last_word_id: row && row.last_word_id != null ? Number(row.last_word_id) : null
  });
});

router.put('/groups/:id/progress', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const mode = body && body.order_mode === 'order' ? 'order' : 'random';
  const lastWordId = body && body.last_word_id != null && body.last_word_id !== ''
    ? Number(body.last_word_id)
    : null;

  await run(c.env.DB, `
    INSERT INTO study_progress (user_id, group_id, order_mode, last_word_id, updated_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, group_id) DO UPDATE SET
      order_mode   = excluded.order_mode,
      last_word_id = COALESCE(excluded.last_word_id, study_progress.last_word_id),
      updated_at   = CURRENT_TIMESTAMP
  `, [c.get('userId'), c.req.param('id'), mode, lastWordId]);

  return c.json({ ok: true, order_mode: mode, last_word_id: lastWordId });
});

// ============== 各模式起始页 ==============

const GAME_MODES = ['flashcard', 'spelling', 'choice'];

// 管理员设置的起始页（全组共享），未设置的返回 1
router.get('/groups/:id/mode-config', requireAuth, async (c) => {
  const rows = await all(c.env.DB,
    'SELECT mode, start_page FROM mode_config WHERE group_id = ?', [c.req.param('id')]);
  const map = {};
  GAME_MODES.forEach(m => { map[m] = 1; });
  rows.forEach(r => {
    if (GAME_MODES.includes(r.mode)) map[r.mode] = Number(r.start_page) || 1;
  });
  return c.json(map);
});

// 仅管理员可改
router.put('/groups/:id/mode-config', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const mode = body && body.mode;
  if (!GAME_MODES.includes(mode)) return c.json({ error: '无效的模式' }, 400);
  const page = Math.max(1, Number(body && body.start_page) || 1);

  await run(c.env.DB, `
    INSERT INTO mode_config (group_id, mode, start_page, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(group_id, mode) DO UPDATE SET
      start_page = excluded.start_page,
      updated_at = CURRENT_TIMESTAMP
  `, [c.req.param('id'), mode, page]);

  return c.json({ ok: true, mode, start_page: page });
});

// 当前用户已确认采用的起始页
router.get('/groups/:id/mode-progress', requireAuth, async (c) => {
  const rows = await all(c.env.DB,
    'SELECT mode, start_page FROM user_mode_progress WHERE user_id = ? AND group_id = ?',
    [c.get('userId'), c.req.param('id')]);
  const map = {};
  rows.forEach(r => { map[r.mode] = Number(r.start_page) || 1; });
  return c.json(map);
});

// 用户点「从该页开始」后写入
router.put('/groups/:id/mode-progress', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const mode = body && body.mode;
  if (!GAME_MODES.includes(mode)) return c.json({ error: '无效的模式' }, 400);
  const page = Math.max(1, Number(body && body.start_page) || 1);

  await run(c.env.DB, `
    INSERT INTO user_mode_progress (user_id, group_id, mode, start_page, updated_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, group_id, mode) DO UPDATE SET
      start_page = excluded.start_page,
      updated_at = CURRENT_TIMESTAMP
  `, [c.get('userId'), c.req.param('id'), mode, page]);

  return c.json({ ok: true, mode, start_page: page });
});

// ============== 单词 ==============

router.get('/groups/:id/words', requireAuth, async (c) => {
  const groupId = c.req.param('id');
  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return c.json({ error: '分组不存在' }, 404);

  const words = await all(c.env.DB, `
    SELECT w.*, lr.level, lr.correct_count, lr.wrong_count, lr.last_reviewed, lr.next_review, lr.mastered
    FROM words w
    LEFT JOIN learning_records lr ON lr.word_id = w.id AND lr.user_id = ?
    WHERE w.group_id = ?
    ORDER BY w.id ASC
  `, [c.get('userId'), groupId]);

  // 首屏同步补 6 个缺音标的词，并把结果直接合并进本次响应（无需刷新）
  if (words.some(w => !w.us_phone)) {
    try {
      const { results } = await fillPhoneticBatch(c.env.DB, 6);
      if (results.length > 0) {
        const map = new Map(results.map(r => [r.id, r]));
        for (const w of words) {
          const r = map.get(w.id);
          if (r) { w.us_phone = r.us; w.uk_phone = r.uk; }
        }
      }
    } catch (e) { /* 音标是增强项，失败不影响词表返回 */ }
  }

  // 剩下的在后台继续补，不阻塞本次返回
  await schedulePhoneticFill(c.env.DB, execCtx(c), groupId);

  return c.json(words);
});

// 批量导入词条，格式：term@english_def<br>chinese_def
// 知识点(kind=knowledge)可追加：第4段@code@theme@tier（大纲编号/主题/分层）
router.post('/groups/:id/words/import', requireAuth, requireAdmin, async (c) => {
  const groupId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const text = body && body.text;
  const kind = (body && body.kind) || 'vocab';

  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return c.json({ error: '分组不存在' }, 404);
  if (!text) return c.json({ error: '内容不能为空' }, 400);

  const lines = String(text).split(/\r?\n/).filter(l => l.trim());
  const statements = [];
  let failed = 0;
  let skipped = 0;

  // 组内去重：同一术语（忽略大小写）重复导入时跳过，避免条目翻倍
  const existing = await all(c.env.DB,
    'SELECT LOWER(word) AS w FROM words WHERE group_id = ?', [groupId]);
  const seen = new Set(existing.map(r => r.w));

  for (const line of lines) {
    const atIdx = line.indexOf('@');
    if (atIdx < 0) { failed++; continue; }

    const word = line.substring(0, atIdx).trim();
    const rest = line.substring(atIdx + 1);
    const brIdx = rest.toLowerCase().indexOf('<br>');
    let englishDef;
    let chineseDef;
    if (brIdx >= 0) {
      englishDef = rest.substring(0, brIdx).trim();
      chineseDef = rest.substring(brIdx + 4).trim();
    } else {
      englishDef = rest.trim();
      chineseDef = '';
    }
    if (!word) { failed++; continue; }

    const lower = word.toLowerCase();
    if (seen.has(lower)) { skipped++; continue; }
    seen.add(lower);

    statements.push(c.env.DB
      .prepare('INSERT INTO words (group_id, word, english_def, chinese_def, kind) VALUES (?, ?, ?, ?, ?)')
      .bind(groupId, word, englishDef, chineseDef, kind));
  }

  if (statements.length > 0) {
    await batch(c.env.DB, statements);
    // 一次性为该账号补齐这些词的学习记录（已存在的忽略）
    await run(c.env.DB,
      'INSERT OR IGNORE INTO learning_records (user_id, word_id) SELECT ?, id FROM words WHERE group_id = ?',
      [c.get('userId'), groupId]);
  }

  await schedulePhoneticFill(c.env.DB, execCtx(c), groupId);

  return c.json({ success: statements.length, skipped, failed });
});

router.post('/groups/:id/words', requireAuth, requireAdmin, async (c) => {
  const groupId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const word = body && body.word;
  const englishDef = body && body.englishDef;
  const chineseDef = body && body.chineseDef;
  const kind = (body && body.kind) || 'vocab';
  const code = (body && body.code) || '';
  const theme = (body && body.theme) || '';
  const tier = (body && body.tier) || '';
  const isSyllabus = (body && body.isSyllabus) ? 1 : 0;

  const group = await first(c.env.DB, 'SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return c.json({ error: '分组不存在' }, 404);
  if (!word) return c.json({ error: '单词不能为空' }, 400);

  const id = await insert(c.env.DB,
    'INSERT INTO words (group_id, word, english_def, chinese_def, kind, code, theme, tier, is_syllabus) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [groupId, word, englishDef || '', chineseDef || '', kind, code, theme, tier, isSyllabus]);
  await run(c.env.DB,
    'INSERT OR IGNORE INTO learning_records (user_id, word_id) VALUES (?, ?)',
    [c.get('userId'), id]);

  fillPhoneticForWord(c.env.DB, execCtx(c), id, word);

  return c.json({ id, word, englishDef, chineseDef, kind, code, theme, tier, is_syllabus: isSyllabus });
});

router.put('/words/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const word = body && body.word;
  const englishDef = body && body.englishDef;
  const chineseDef = body && body.chineseDef;
  const kind = (body && body.kind) || 'vocab';
  const code = (body && body.code) || '';
  const theme = (body && body.theme) || '';
  const tier = (body && body.tier) || '';
  const isSyllabus = (body && body.isSyllabus) ? 1 : 0;

  const w = await first(c.env.DB, 'SELECT * FROM words WHERE id = ?', [id]);
  if (!w) return c.json({ error: '词汇不存在' }, 404);

  // 只有单词拼写变化时才清空音标并重新抓取；改释义不影响音标
  const wordChanged = word && String(word).toLowerCase() !== String(w.word).toLowerCase();
  if (wordChanged) {
    await run(c.env.DB,
      'UPDATE words SET word=?, english_def=?, chinese_def=?, kind=?, code=?, theme=?, tier=?, is_syllabus=?, us_phone=?, uk_phone=? WHERE id=?',
      [word, englishDef, chineseDef, kind, code, theme, tier, isSyllabus, '', '', id]);
    fillPhoneticForWord(c.env.DB, execCtx(c), Number(id), word);
  } else {
    await run(c.env.DB,
      'UPDATE words SET word=?, english_def=?, chinese_def=?, kind=?, code=?, theme=?, tier=?, is_syllabus=? WHERE id=?',
      [word, englishDef, chineseDef, kind, code, theme, tier, isSyllabus, id]);
  }
  return c.json({ ok: true });
});

router.delete('/words/:id', requireAuth, requireAdmin, async (c) => {
  const w = await first(c.env.DB, 'SELECT id FROM words WHERE id = ?', [c.req.param('id')]);
  if (!w) return c.json({ error: '词汇不存在' }, 404);

  await run(c.env.DB, 'DELETE FROM learning_records WHERE word_id = ?', [c.req.param('id')]);
  await run(c.env.DB, 'DELETE FROM words WHERE id = ?', [c.req.param('id')]);
  return c.json({ ok: true });
});

// ============== 大纲自动导入（按学科 syllabus_code 定位，不依赖当前打开的分组） ==============
// 需求：导入到「学科代码对应的分组」，不一定打开；自动建组 + 写数据

// 依据学科 syllabus_code 查已建的大纲分组（知识点/词汇各一个）
async function findSyllabusGroups(c, subjectId, stage, subject) {
  const groups = await all(c.env.DB, `
    SELECT * FROM groups WHERE stage = ? AND subject = ? AND category IN ('knowledge','vocab')
    AND name LIKE '大纲%' ORDER BY id ASC
  `, [stage, subject]);
  return groups;
}

// 自动建（或取）大纲分组（category=knowledge/vocab）
async function ensureSyllabusGroup(c, subjectId, stage, subject, subjectName, code, category, icon) {
  const rows = await all(c.env.DB, `
    SELECT * FROM groups WHERE stage = ? AND subject = ? AND category = ? AND name LIKE '大纲%'
    ORDER BY id ASC LIMIT 1
  `, [stage, subject, category]);
  if (rows.length) return rows[0].id;

  const catName = category === 'knowledge' ? '知识点' : '大纲词汇';
  const name = `大纲${subjectName}${code ? ' ' + code : ''}·${catName}`;
  const id = await insert(c.env.DB,
    'INSERT INTO groups (user_id, name, description, stage, subject, category) VALUES (?, ?, ?, ?, ?, ?)',
    [c.get('userId'), name, '来自 Cambridge 大纲自动导入', stage, subject, category]);
  return id;
}

// POST /api/syllabus/import  body: { subject_id, items, category }
// 依据学科 syllabus_code 定位，自动建组；不依赖当前打开的分组
router.post('/syllabus/import', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const subjectId = body && body.subject_id;
  let subject = null;
  if (subjectId) {
    subject = await first(c.env.DB, 'SELECT * FROM subjects WHERE id = ?', [subjectId]);
  } else if (body && body.stage_key && body.subject_key) {
    subject = await first(c.env.DB,
      'SELECT * FROM subjects WHERE stage_key = ? AND key = ?',
      [body.stage_key, body.subject_key]);
  }
  if (!subject) return c.json({ error: '学科不存在' }, 404);
  if (!subject.syllabus_code) return c.json({ error: '该学科未配置学科代码' }, 400);

  const items = (body && body.items) || [];
  if (!Array.isArray(items) || !items.length) {
    return c.json({ error: '缺少大纲数据（items）' }, 400);
  }
  const category = (body && body.category) === 'vocab' ? 'vocab' : 'knowledge';

  const groupId = await ensureSyllabusGroup(
    c, subject.id, subject.stage_key, subject.key, subject.name,
    subject.syllabus_code, category, category === 'knowledge' ? '📘' : '📖');

  const stmts = [];
  let inserted = 0;
  let skipped = 0;
  const existing = await all(c.env.DB,
    'SELECT LOWER(word) AS w, LOWER(COALESCE(tier,\'\')) AS t FROM words WHERE group_id = ?', [groupId]);
  const seen = new Set(existing.map(r => r.w + '|' + r.t));

  for (const it of items) {
    const term = (it.term || it.word || '').trim();
    const en = (it.english_def || '').trim();
    const cn = (it.chinese_def || '').trim();
    const tier = (it.tier || '').trim();
    if (!term || !en) continue;
    const lower = term.toLowerCase() + '|' + tier.toLowerCase();
    if (seen.has(lower)) { skipped++; continue; }
    seen.add(lower);
    stmts.push(c.env.DB.prepare(
      `INSERT INTO words (group_id, word, english_def, chinese_def, kind, code, theme, tier, is_syllabus)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).bind(groupId, term, en, cn, category, it.code || '', it.theme || '', it.tier || ''));
    inserted++;
  }
  if (stmts.length) {
    await batch(c.env.DB, stmts);
    await run(c.env.DB,
      'INSERT OR IGNORE INTO learning_records (user_id, word_id) SELECT ?, id FROM words WHERE group_id = ?',
      [c.get('userId'), groupId]);
  }

  return c.json({ ok: true, group_id: groupId, inserted, skipped });
});

export default router;
