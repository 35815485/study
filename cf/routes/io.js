// 导入导出：全库 / 单分组 / 学习进度（JSON v3）
import { Hono } from 'hono';
import { all, first, run, insert, batch } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';
import { schedulePhoneticFill } from '../phonetic.js';
import { execCtx } from '../ctx.js';

const router = new Hono();

const VERSION = 3;
const MAX_GROUPS = 200;
const MAX_WORDS = 20000;

// 阶段/学科归一化：旧数据无 stage 默认为 igcse；英文(english)并入 IGCSE 英语
function normalizeStageSubject(g) {
  const subject = String((g && g.subject) || 'igcse').trim() || 'igcse';
  const stage = String((g && g.stage) || '').trim() || 'igcse';
  return { stage, subject };
}

// 分组唯一键：阶段 + 学科 + 分类 + 名称（名称忽略大小写）
function groupKey(g) {
  const { stage, subject } = normalizeStageSubject(g);
  const category = (g && g.category) || 'vocab';
  const name = String((g && g.name) || '').trim().toLowerCase();
  return `${stage}|${subject}|${category}|${name}`;
}

function nowIso() {
  return new Date().toISOString();
}

// 兼容旧客户端：没有 data 包装时，body 本身就是备份内容，且按替换模式处理
function parsePayload(body) {
  const hasData = !!(body && body.data && typeof body.data === 'object');
  const data = hasData ? body.data : body;
  let mode = body && body.mode;
  if (mode !== 'merge' && mode !== 'replace') mode = hasData ? 'merge' : 'replace';
  return { data, mode };
}

function countOf(rows) {
  return rows ? Number(rows.c) || 0 : 0;
}

// ============== 导出 ==============

async function buildExport(db, userId, scope, groupId) {
  const user = await first(db, 'SELECT username FROM users WHERE id = ?', [userId]);

  let groups;
  if (scope === 'group') {
    groups = await all(db, 'SELECT * FROM groups WHERE id = ?', [groupId]);
    if (!groups.length) return null;
  } else {
    groups = await all(db, 'SELECT * FROM groups ORDER BY id');
  }
  const groupIds = new Set(groups.map(g => Number(g.id)));

  const words = scope === 'group'
    ? await all(db, 'SELECT * FROM words WHERE group_id = ? ORDER BY id', [groupId])
    : await all(db, 'SELECT * FROM words ORDER BY group_id, id');
  const wordIds = new Set(words.map(w => Number(w.id)));

  // 记录、进度都只取当前账号；用 JS 过滤，避免 D1 绑定参数上限
  const records = await all(db, 'SELECT * FROM learning_records WHERE user_id = ?', [userId]);
  const study = await all(db, 'SELECT * FROM study_progress WHERE user_id = ?', [userId]);
  const cfg = await all(db, 'SELECT * FROM mode_config');
  const ump = await all(db, 'SELECT * FROM user_mode_progress WHERE user_id = ?', [userId]);

  // 阶段/学科配置（全库备份时带上，便于换设备/恢复）
  const stages = scope === 'group' ? [] : await all(db, 'SELECT * FROM stages ORDER BY sort, id');
  const subjects = scope === 'group' ? [] : await all(db, 'SELECT * FROM subjects ORDER BY stage_key, sort, id');

  return {
    version: VERSION,
    scope,
    exported_at: nowIso(),
    exported_by: user ? user.username : '',
    groups: groups.map(g => ({ ...g, stage: normalizeStageSubject(g).stage, subject: normalizeStageSubject(g).subject })),
    stages,
    subjects,
    words,
    learning_records: records
      .filter(r => wordIds.has(Number(r.word_id)))
      .map(r => ({
        word_id: Number(r.word_id),
        level: Number(r.level) || 0,
        correct_count: Number(r.correct_count) || 0,
        wrong_count: Number(r.wrong_count) || 0,
        last_reviewed: r.last_reviewed || null,
        next_review: r.next_review || null,
        mastered: Number(r.mastered) || 0,
        mistake_streak: Number(r.mistake_streak) || 0
      })),
    study_progress: study
      .filter(r => groupIds.has(Number(r.group_id)))
      .map(r => ({
        group_id: Number(r.group_id),
        order_mode: r.order_mode === 'order' ? 'order' : 'random',
        last_word_id: r.last_word_id == null ? null : Number(r.last_word_id)
      })),
    mode_config: cfg
      .filter(r => groupIds.has(Number(r.group_id)))
      .map(r => ({
        group_id: Number(r.group_id),
        mode: r.mode,
        start_page: Number(r.start_page) || 1
      })),
    user_mode_progress: ump
      .filter(r => groupIds.has(Number(r.group_id)))
      .map(r => ({
        group_id: Number(r.group_id),
        mode: r.mode,
        start_page: Number(r.start_page) || 1
      })),
    // 题库 / 考核（阶段 3 / 4）：题目、试卷、答卷
    questions: scope === 'group'
      ? await all(db, 'SELECT * FROM questions WHERE group_id = ? ORDER BY id', [groupId])
      : await all(db, 'SELECT * FROM questions ORDER BY group_id, id'),
    exams: scope === 'group'
      ? await all(db, 'SELECT * FROM exams WHERE group_id = ? ORDER BY id', [groupId])
      : await all(db, 'SELECT * FROM exams ORDER BY group_id, id'),
    exam_records: scope === 'group' ? [] : await all(db, 'SELECT * FROM exam_records')
  };
}

router.get('/export', requireAuth, requireAdmin, async (c) => {
  const scope = c.req.query('scope') === 'group' ? 'group' : 'full';
  const groupId = c.req.query('group_id');
  if (scope === 'group' && !groupId) return c.json({ error: '缺少 group_id' }, 400);

  try {
    const data = await buildExport(c.env.DB, c.get('userId'), scope, groupId);
    if (!data) return c.json({ error: '分组不存在' }, 404);
    return c.json(data);
  } catch (e) {
    console.error(e);
    return c.json({ error: '导出失败' }, 500);
  }
});

// 只导出当前账号的学习进度（含可读定位信息，恢复时不依赖 word_id）
router.get('/export/progress', requireAuth, async (c) => {
  const db = c.env.DB;
  const userId = c.get('userId');
  try {
    const user = await first(db, 'SELECT username FROM users WHERE id = ?', [userId]);

    const records = await all(db, `
      SELECT g.stage, g.subject, g.category, g.name AS group_name, w.word,
             lr.level, lr.correct_count, lr.wrong_count, lr.last_reviewed,
             lr.next_review, lr.mastered, lr.mistake_streak
      FROM learning_records lr
      JOIN words w  ON w.id = lr.word_id
      JOIN groups g ON g.id = w.group_id
      WHERE lr.user_id = ?
      ORDER BY g.id, w.id
    `, [userId]);

    const study = await all(db, `
      SELECT g.stage, g.subject, g.category, g.name AS group_name,
             sp.order_mode, w.word AS last_word
      FROM study_progress sp
      JOIN groups g ON g.id = sp.group_id
      LEFT JOIN words w ON w.id = sp.last_word_id
      WHERE sp.user_id = ?
    `, [userId]);

    const modes = await all(db, `
      SELECT g.stage, g.subject, g.category, g.name AS group_name, ump.mode, ump.start_page
      FROM user_mode_progress ump
      JOIN groups g ON g.id = ump.group_id
      WHERE ump.user_id = ?
    `, [userId]);

    return c.json({
      version: VERSION,
      scope: 'progress',
      exported_at: nowIso(),
      exported_by: user ? user.username : '',
      records: records.map(r => ({
        stage: normalizeStageSubject(r).stage,
        subject: normalizeStageSubject(r).subject,
        category: r.category || 'vocab',
        group: r.group_name,
        word: r.word,
        level: Number(r.level) || 0,
        correct_count: Number(r.correct_count) || 0,
        wrong_count: Number(r.wrong_count) || 0,
        last_reviewed: r.last_reviewed || null,
        next_review: r.next_review || null,
        mastered: Number(r.mastered) || 0,
        mistake_streak: Number(r.mistake_streak) || 0
      })),
      study_progress: study.map(r => ({
        stage: normalizeStageSubject(r).stage,
        subject: normalizeStageSubject(r).subject,
        category: r.category || 'vocab',
        group: r.group_name,
        order_mode: r.order_mode === 'order' ? 'order' : 'random',
        last_word: r.last_word || ''
      })),
      user_mode_progress: modes.map(r => ({
        stage: normalizeStageSubject(r).stage,
        subject: normalizeStageSubject(r).subject,
        category: r.category || 'vocab',
        group: r.group_name,
        mode: r.mode,
        start_page: Number(r.start_page) || 1
      }))
    });
  } catch (e) {
    console.error(e);
    return c.json({ error: '导出进度失败' }, 500);
  }
});

// ============== 导入预检（不写库） ==============

async function analyzeImport(db, data, mode) {
  const scope = data && data.scope === 'group' ? 'group' : 'full';
  const groupsIn = Array.isArray(data && data.groups) ? data.groups : [];
  const wordsIn = Array.isArray(data && data.words) ? data.words : [];

  let groupsNew = 0;
  let groupsMatched = 0;
  let wordsNew = 0;
  let wordsUpdated = 0;
  let willClearGroups = 0;
  let willClearWords = 0;

  if (mode === 'replace' && scope === 'full') {
    willClearGroups = countOf(await first(db, 'SELECT COUNT(*) AS c FROM groups'));
    willClearWords = countOf(await first(db, 'SELECT COUNT(*) AS c FROM words'));
    groupsNew = groupsIn.length;
    wordsNew = wordsIn.length;
  } else if (mode === 'replace' && scope === 'group') {
    const existing = await all(db, 'SELECT id, name, stage, subject, category FROM groups');
    const byKey = new Map(existing.map(g => [groupKey(g), g]));
    const src = groupsIn[0];
    const target = src ? byKey.get(groupKey(src)) : null;
    if (target) {
      groupsMatched = 1;
      willClearGroups = 1;
      willClearWords = countOf(await first(db,
        'SELECT COUNT(*) AS c FROM words WHERE group_id = ?', [target.id]));
    } else {
      groupsNew = 1;
    }
    wordsNew = wordsIn.length;
  } else {
    // 合并
    const existing = await all(db, 'SELECT id, name, stage, subject, category FROM groups');
    const byKey = new Map(existing.map(g => [groupKey(g), g]));
    const targetOfSrc = new Map();
    for (const g of groupsIn) {
      const hit = byKey.get(groupKey(g));
      if (hit) {
        groupsMatched++;
        targetOfSrc.set(Number(g.id), Number(hit.id));
      } else {
        groupsNew++;
      }
    }

    const wordIndex = new Set();
    for (const gid of new Set(targetOfSrc.values())) {
      const rows = await all(db, 'SELECT LOWER(word) AS w FROM words WHERE group_id = ?', [gid]);
      rows.forEach(r => wordIndex.add(`${gid}|${r.w}`));
    }

    for (const w of wordsIn) {
      const targetId = targetOfSrc.get(Number(w.group_id));
      const key = `${targetId}|${String(w.word || '').toLowerCase()}`;
      if (targetId && wordIndex.has(key)) wordsUpdated++;
      else wordsNew++;
    }
  }

  return {
    ok: true,
    scope,
    mode,
    version: Number(data && data.version) || 0,
    exported_by: (data && data.exported_by) || '',
    groups_new: groupsNew,
    groups_matched: groupsMatched,
    words_new: wordsNew,
    words_updated: wordsUpdated,
    will_clear_groups: willClearGroups,
    will_clear_words: willClearWords
  };
}

router.post('/import/preview', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => null);
  const { data, mode } = parsePayload(body);
  if (!data || !Array.isArray(data.groups)) {
    return c.json({ error: '无效的 JSON 文件' }, 400);
  }
  if (data.groups.length > MAX_GROUPS) return c.json({ error: `分组数量超过上限 ${MAX_GROUPS}` }, 400);
  if (Array.isArray(data.words) && data.words.length > MAX_WORDS) {
    return c.json({ error: `条目数量超过上限 ${MAX_WORDS}，请分批导入` }, 400);
  }

  try {
    return c.json(await analyzeImport(c.env.DB, data, mode));
  } catch (e) {
    console.error(e);
    return c.json({ error: '预检失败: ' + e.message }, 500);
  }
});

// ============== 导入执行 ==============

// 单分组替换：只清空这个分组的词与相关进度
async function clearOneGroup(db, groupId) {
  const rows = await all(db, 'SELECT id FROM words WHERE group_id = ?', [groupId]);
  const ids = rows.map(r => Number(r.id));
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const marks = chunk.map(() => '?').join(',');
    await run(db, `DELETE FROM learning_records WHERE word_id IN (${marks})`, chunk);
  }
  await run(db, 'DELETE FROM study_progress WHERE group_id = ?', [groupId]);
  await run(db, 'DELETE FROM mode_config WHERE group_id = ?', [groupId]);
  await run(db, 'DELETE FROM user_mode_progress WHERE group_id = ?', [groupId]);
  await run(db, 'DELETE FROM words WHERE group_id = ?', [groupId]);
}

// 导入阶段/学科配置：按 key upsert，补齐缺失，不覆盖已改名
async function importStagesSubjects(db, data) {
  const stages = Array.isArray(data.stages) ? data.stages : [];
  const subjects = Array.isArray(data.subjects) ? data.subjects : [];
  const stmts = [];
  for (const s of stages) {
    if (!s || !s.key || !s.name) continue;
    stmts.push(db.prepare(`
      INSERT INTO stages (key, name, icon, sort) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET icon = COALESCE(NULLIF(excluded.icon, ''), stages.icon)
    `).bind(s.key, s.name, s.icon || '🎓', Number(s.sort) || 0));
  }
  for (const s of subjects) {
    if (!s || !s.stage_key || !s.key || !s.name) continue;
    stmts.push(db.prepare(`
      INSERT INTO subjects (stage_key, key, name, icon, sort) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(stage_key, key) DO UPDATE SET icon = COALESCE(NULLIF(excluded.icon, ''), subjects.icon)
    `).bind(s.stage_key, s.key, s.name, s.icon || '📘', Number(s.sort) || 0));
  }
  if (stmts.length) await batch(db, stmts);
}

async function runImport(db, userId, data, mode) {
  const scope = data.scope === 'group' ? 'group' : 'full';
  const groupsIn = data.groups || [];
  const wordsIn = data.words || [];
  if (!groupsIn.length) throw new Error('文件中没有分组');

  // 全库导入：先补齐阶段/学科配置
  if (scope === 'full') {
    await importStagesSubjects(db, data);
  }

  const stats = {
    ok: true,
    scope,
    mode,
    groups_created: 0,
    groups_matched: 0,
    words_created: 0,
    words_updated: 0,
    words_skipped: 0,
    records_imported: 0,
    records_unmatched: 0,
    progress_imported: 0
  };

  const groupMap = new Map(); // 文件内 group.id -> 实际 group.id
  const wordMap = new Map();  // 文件内 word.id  -> 实际 word.id

  // 全库替换：清空九张表后按原 ID 重建
  if (mode === 'replace' && scope === 'full') {
    await batch(db, [
      db.prepare('DELETE FROM exam_records'),
      db.prepare('DELETE FROM exams'),
      db.prepare('DELETE FROM questions'),
      db.prepare('DELETE FROM learning_records'),
      db.prepare('DELETE FROM user_mode_progress'),
      db.prepare('DELETE FROM mode_config'),
      db.prepare('DELETE FROM study_progress'),
      db.prepare('DELETE FROM words'),
      db.prepare('DELETE FROM groups')
    ]);

    const stmts = groupsIn.map(g => {
      const ns = normalizeStageSubject(g);
      return db.prepare(
        'INSERT INTO groups (id, user_id, name, description, stage, subject, category, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(Number(g.id), userId, g.name, g.description || '',
        ns.stage, ns.subject, g.category || 'vocab', g.created_at || nowIso());
    });
    await batch(db, stmts);
    groupsIn.forEach(g => groupMap.set(Number(g.id), Number(g.id)));
    stats.groups_created = groupsIn.length;

    const wordStmts = wordsIn.map(w => db.prepare(
      'INSERT INTO words (id, group_id, word, english_def, chinese_def, us_phone, uk_phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(Number(w.id), Number(w.group_id), w.word, w.english_def || '', w.chinese_def || '',
      w.us_phone || '', w.uk_phone || '', w.created_at || nowIso()));
    await batch(db, wordStmts);
    wordsIn.forEach(w => wordMap.set(Number(w.id), Number(w.id)));
    stats.words_created = wordsIn.length;
  } else {
    let existing = await all(db, 'SELECT * FROM groups');
    const byKey = new Map(existing.map(g => [groupKey(g), g]));

    // 单分组替换：先清空匹配到的分组
    if (mode === 'replace' && scope === 'group') {
      const src = groupsIn[0];
      const target = byKey.get(groupKey(src));
      if (target) {
        await clearOneGroup(db, Number(target.id));
        groupMap.set(Number(src.id), Number(target.id));
        stats.groups_matched = 1;
        // 该分组已清空，后续词全部按新增处理
        existing = existing.filter(g => Number(g.id) !== Number(target.id));
      }
    }

    // 分组：匹配或新建
    for (const g of groupsIn) {
      if (groupMap.has(Number(g.id))) continue;
      const hit = mode === 'merge' ? byKey.get(groupKey(g)) : null;
      if (hit) {
        groupMap.set(Number(g.id), Number(hit.id));
        stats.groups_matched++;
      } else {
        const ns = normalizeStageSubject(g);
        const newId = await insert(db,
          'INSERT INTO groups (user_id, name, description, stage, subject, category, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [userId, g.name, g.description || '', ns.stage, ns.subject,
            g.category || 'vocab', nowIso()]);
        groupMap.set(Number(g.id), Number(newId));
        stats.groups_created++;
      }
    }

    // 现有词索引：目标分组 + 小写单词
    const wordIndex = new Map();
    for (const gid of new Set(groupMap.values())) {
      const rows = await all(db, 'SELECT id, LOWER(word) AS w FROM words WHERE group_id = ?', [gid]);
      rows.forEach(r => wordIndex.set(`${gid}|${r.w}`, Number(r.id)));
    }

    for (const w of wordsIn) {
      const targetGid = groupMap.get(Number(w.group_id));
      if (!targetGid) { stats.words_skipped++; continue; }

      const lower = String(w.word || '').toLowerCase();
      const key = `${targetGid}|${lower}`;
      const hitId = wordIndex.get(key);
      const us = w.us_phone || '';
      const uk = w.uk_phone || '';

      if (hitId) {
        // 更新释义；音标只在现值为空时补，不覆盖已有发音数据
        await run(db, `
          UPDATE words SET english_def = ?, chinese_def = ?,
            us_phone = CASE WHEN us_phone IS NULL OR us_phone = '' THEN ? ELSE us_phone END,
            uk_phone = CASE WHEN uk_phone IS NULL OR uk_phone = '' THEN ? ELSE uk_phone END
          WHERE id = ?
        `, [w.english_def || '', w.chinese_def || '', us, uk, hitId]);
        wordMap.set(Number(w.id), hitId);
        stats.words_updated++;
      } else {
        const newId = await insert(db,
          'INSERT INTO words (group_id, word, english_def, chinese_def, us_phone, uk_phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [targetGid, w.word, w.english_def || '', w.chinese_def || '', us, uk, nowIso()]);
        wordIndex.set(key, Number(newId));
        wordMap.set(Number(w.id), Number(newId));
        stats.words_created++;
      }
    }
  }

  // 学习记录：按 wordMap 还原到当前账号
  const recordStmts = [];
  for (const r of data.learning_records || []) {
    const wordId = wordMap.get(Number(r.word_id));
    if (!wordId) { stats.records_unmatched++; continue; }
    recordStmts.push(db.prepare(`
      INSERT INTO learning_records
        (user_id, word_id, level, correct_count, wrong_count, last_reviewed, next_review, mastered, mistake_streak)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, word_id) DO UPDATE SET
        level = excluded.level,
        correct_count = excluded.correct_count,
        wrong_count = excluded.wrong_count,
        last_reviewed = excluded.last_reviewed,
        next_review = excluded.next_review,
        mastered = excluded.mastered,
        mistake_streak = excluded.mistake_streak
    `).bind(userId, wordId, Number(r.level) || 0, Number(r.correct_count) || 0,
      Number(r.wrong_count) || 0, r.last_reviewed || null, r.next_review || null,
      Number(r.mastered) || 0, Number(r.mistake_streak) || 0));
    stats.records_imported++;
  }
  if (recordStmts.length) await batch(db, recordStmts);

  // 续学进度
  for (const p of data.study_progress || []) {
    const gid = groupMap.get(Number(p.group_id));
    if (!gid) continue;
    const lastId = p.last_word_id == null ? null : (wordMap.get(Number(p.last_word_id)) || null);
    await run(db, `
      INSERT INTO study_progress (user_id, group_id, order_mode, last_word_id, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, group_id) DO UPDATE SET
        order_mode = excluded.order_mode,
        last_word_id = COALESCE(excluded.last_word_id, study_progress.last_word_id),
        updated_at = CURRENT_TIMESTAMP
    `, [userId, gid, p.order_mode === 'order' ? 'order' : 'random', lastId]);
    stats.progress_imported++;
  }

  // 管理员起始页配置（全组共享）
  for (const m of data.mode_config || []) {
    const gid = groupMap.get(Number(m.group_id));
    if (!gid || !m.mode) continue;
    await run(db, `
      INSERT INTO mode_config (group_id, mode, start_page, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(group_id, mode) DO UPDATE SET
        start_page = excluded.start_page,
        updated_at = CURRENT_TIMESTAMP
    `, [gid, m.mode, Math.max(1, Number(m.start_page) || 1)]);
  }

  // 学生已确认的起始页
  for (const m of data.user_mode_progress || []) {
    const gid = groupMap.get(Number(m.group_id));
    if (!gid || !m.mode) continue;
    await run(db, `
      INSERT INTO user_mode_progress (user_id, group_id, mode, start_page, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, group_id, mode) DO UPDATE SET
        start_page = excluded.start_page,
        updated_at = CURRENT_TIMESTAMP
    `, [userId, gid, m.mode, Math.max(1, Number(m.start_page) || 1)]);
  }

  // ===== 题库题目（阶段 3）：按 group 映射 + 题干去重，合并模式下只补缺失 =====
  const qMap = new Map(); // 文件内 question.id -> 实际 question.id
  if (Array.isArray(data.questions) && data.questions.length) {
    // 收集目标分组的现有题目索引：group_id + 题干
    const qIndex = new Map();
    for (const gid of new Set(groupMap.values())) {
      const rows = await all(db, 'SELECT id, stem FROM questions WHERE group_id = ?', [gid]);
      rows.forEach(r => qIndex.set(`${gid}|${String(r.stem || '').trim()}`, Number(r.id)));
    }
    for (const q of data.questions) {
      const targetGid = groupMap.get(Number(q.group_id));
      if (!targetGid) continue;
      const stemKey = `${targetGid}|${String(q.stem || '').trim()}`;
      const hitId = qIndex.get(stemKey);
      if (hitId) {
        // 更新（解析等，保留 answer）
        await run(db,
          'UPDATE questions SET option_a = ?, option_b = ?, option_c = ?, option_d = ?, answer = ?, explain = ? WHERE id = ?',
          [q.option_a || '', q.option_b || '', q.option_c || null, q.option_d || null,
            String(q.answer || '').trim().toUpperCase(), q.explain || '', hitId]);
        qMap.set(Number(q.id), hitId);
      } else {
        const newId = await insert(db,
          'INSERT INTO questions (group_id, stem, option_a, option_b, option_c, option_d, answer, explain, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [targetGid, q.stem, q.option_a || '', q.option_b || '', q.option_c || null, q.option_d || null,
            String(q.answer || '').trim().toUpperCase(), q.explain || '', q.created_at || nowIso()]);
        qIndex.set(stemKey, Number(newId));
        qMap.set(Number(q.id), Number(newId));
      }
    }
  }

  // ===== 考核试卷（阶段 4）=====
  const eMap = new Map(); // 文件内 exam.id -> 实际 exam.id
  if (Array.isArray(data.exams) && data.exams.length) {
    const eIndex = new Map();
    for (const gid of new Set(groupMap.values())) {
      const rows = await all(db, 'SELECT id, name FROM exams WHERE group_id = ?', [gid]);
      rows.forEach(r => eIndex.set(`${gid}|${String(r.name || '').trim()}`, Number(r.id)));
    }
    for (const e of data.exams) {
      const targetGid = groupMap.get(Number(e.group_id));
      if (!targetGid) continue;
      const key = `${targetGid}|${String(e.name || '').trim()}`;
      const hitId = eIndex.get(key);
      if (hitId) {
        await run(db,
          'UPDATE exams SET question_count = ?, time_limit_minutes = ? WHERE id = ?',
          [Math.max(1, Number(e.question_count) || 10), Math.max(1, Number(e.time_limit_minutes) || 15), hitId]);
        eMap.set(Number(e.id), hitId);
      } else {
        const newId = await insert(db,
          'INSERT INTO exams (group_id, name, question_count, time_limit_minutes, created_at) VALUES (?, ?, ?, ?, ?)',
          [targetGid, e.name, Math.max(1, Number(e.question_count) || 10),
            Math.max(1, Number(e.time_limit_minutes) || 15), e.created_at || nowIso()]);
        eIndex.set(key, Number(newId));
        eMap.set(Number(e.id), Number(newId));
      }
    }
  }

  // ===== 答卷（阶段 4，只恢复当前账号）=====
  if (Array.isArray(data.exam_records) && data.exam_records.length) {
    for (const r of data.exam_records) {
      const eid = eMap.get(Number(r.exam_id));
      if (!eid) continue;
      await run(db,
        'INSERT INTO exam_records (exam_id, user_id, score, total, answers, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [eid, userId, Number(r.score) || 0, Number(r.total) || 0,
          r.answers || '{}', r.started_at || null, r.finished_at || null]);
    }
  }

  return stats;
}

router.post('/import', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => null);
  const { data, mode } = parsePayload(body);

  if (!data || !Array.isArray(data.groups)) {
    return c.json({ error: '无效的 JSON 文件' }, 400);
  }
  if (data.groups.length > MAX_GROUPS) return c.json({ error: `分组数量超过上限 ${MAX_GROUPS}` }, 400);
  if (Array.isArray(data.words) && data.words.length > MAX_WORDS) {
    return c.json({ error: `条目数量超过上限 ${MAX_WORDS}，请分批导入` }, 400);
  }

  try {
    const stats = await runImport(c.env.DB, c.get('userId'), data, mode);
    // 导入的词若缺音标，后台补全
    await schedulePhoneticFill(c.env.DB, execCtx(c), null);
    return c.json(stats);
  } catch (e) {
    console.error(e);
    return c.json({ error: '导入失败: ' + e.message }, 500);
  }
});

// ============== 只恢复学习进度（所有登录用户） ==============

function progressKey(stage, subject, category, group, word) {
  const s = String(subject || 'igcse').trim() || 'igcse';
  const st = String(stage || 'igcse').trim() || 'igcse';
  return `${st}|${s}|${category || 'vocab'}|${String(group || '').trim().toLowerCase()}|${String(word || '').trim().toLowerCase()}`;
}

router.post('/import/progress', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  const data = body && body.data ? body.data : body;
  if (!data || data.scope !== 'progress') {
    return c.json({ error: '请选择进度备份文件' }, 400);
  }

  const db = c.env.DB;
  const userId = c.get('userId');
  const stats = { ok: true, matched: 0, unmatched: 0, progress_imported: 0 };

  try {
    // 用「阶段 + 学科 + 分类 + 分组名 + 小写单词」定位真正的词，ID 变了也不影响
    const words = await all(db, `
      SELECT w.id AS word_id, LOWER(w.word) AS word,
             g.name AS group_name, g.stage, g.subject, g.category, g.id AS group_id
      FROM words w JOIN groups g ON g.id = w.group_id
    `);
    const index = new Map();
    words.forEach(w => {
      index.set(progressKey(w.stage, w.subject, w.category, w.group_name, w.word), {
        wordId: Number(w.word_id),
        groupId: Number(w.group_id)
      });
    });

    const stmts = [];
    for (const r of data.records || []) {
      const hit = index.get(progressKey(r.stage, r.subject, r.category, r.group, r.word));
      if (!hit) { stats.unmatched++; continue; }
      stmts.push(db.prepare(`
        INSERT INTO learning_records
          (user_id, word_id, level, correct_count, wrong_count, last_reviewed, next_review, mastered, mistake_streak)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, word_id) DO UPDATE SET
          level = excluded.level,
          correct_count = excluded.correct_count,
          wrong_count = excluded.wrong_count,
          last_reviewed = excluded.last_reviewed,
          next_review = excluded.next_review,
          mastered = excluded.mastered,
          mistake_streak = excluded.mistake_streak
      `).bind(userId, hit.wordId, Number(r.level) || 0, Number(r.correct_count) || 0,
        Number(r.wrong_count) || 0, r.last_reviewed || null, r.next_review || null,
        Number(r.mastered) || 0, Number(r.mistake_streak) || 0));
      stats.matched++;
    }
    if (stmts.length) await batch(db, stmts);

    for (const p of data.study_progress || []) {
      const hit = index.get(progressKey(p.stage, p.subject, p.category, p.group, p.last_word));
      const groupRow = hit
        ? { id: hit.groupId }
        : await first(db,
          'SELECT id FROM groups WHERE subject = ? AND category = ? AND LOWER(name) = ?',
          [normalizeSubject(p.subject), p.category || 'vocab', String(p.group || '').toLowerCase()]);
      if (!groupRow) continue;
      await run(db, `
        INSERT INTO study_progress (user_id, group_id, order_mode, last_word_id, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, group_id) DO UPDATE SET
          order_mode = excluded.order_mode,
          last_word_id = COALESCE(excluded.last_word_id, study_progress.last_word_id),
          updated_at = CURRENT_TIMESTAMP
      `, [userId, Number(groupRow.id), p.order_mode === 'order' ? 'order' : 'random',
        hit ? hit.wordId : null]);
      stats.progress_imported++;
    }

    for (const m of data.user_mode_progress || []) {
      const groupRow = await first(db,
        'SELECT id FROM groups WHERE subject = ? AND category = ? AND LOWER(name) = ?',
        [normalizeSubject(m.subject), m.category || 'vocab', String(m.group || '').toLowerCase()]);
      if (!groupRow || !m.mode) continue;
      await run(db, `
        INSERT INTO user_mode_progress (user_id, group_id, mode, start_page, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, group_id, mode) DO UPDATE SET
          start_page = excluded.start_page,
          updated_at = CURRENT_TIMESTAMP
      `, [userId, Number(groupRow.id), m.mode, Math.max(1, Number(m.start_page) || 1)]);
    }

    return c.json(stats);
  } catch (e) {
    console.error(e);
    return c.json({ error: '恢复进度失败: ' + e.message }, 500);
  }
});

export default router;
