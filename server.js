// 词汇学习应用 - 后端主入口
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { initDatabase, saveDatabase, getDb } = require('./db');
const { auth, signToken } = require('./middleware');
const { getNextReviewTime, updateLevel } = require('./spaced-repetition');

const app = express();
const PORT = process.env.PORT || 8000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ============== sql.js 辅助封装 ==============

// 执行查询，返回对象数组
function query(sql, params = []) {
  const db = getDb();
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

// 执行单条查询，返回单个对象
function queryOne(sql, params = []) {
  const rows = query(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

// 执行写操作（INSERT/UPDATE/DELETE）
function run(sql, params = []) {
  const db = getDb();
  db.run(sql, params);
  saveDatabase();
}

// 执行 INSERT，返回 lastInsertRowid
function runInsert(sql, params = []) {
  const db = getDb();
  db.run(sql, params);
  const result = queryOne('SELECT last_insert_rowid() as id');
  saveDatabase();
  return result ? result.id : null;
}

// 检查受影响行数
function runCheck(sql, params = []) {
  const db = getDb();
  db.run(sql, params);
  const info = queryOne('SELECT changes() as cnt');
  saveDatabase();
  return info ? info.cnt : 0;
}

// ============== 权限 ==============

// 管理员校验：仅管理员可增删改词库
function requireAdmin(req, res, next) {
  const u = queryOne('SELECT id, role FROM users WHERE id = ?', [req.userId]);
  if (!u) return res.status(401).json({ error: '用户不存在' });
  if (u.role !== 'admin') return res.status(403).json({ error: '仅管理员可执行此操作' });
  next();
}

// ============== 音标（有道词典，美式/英式） ==============

const phoneticCache = new Map();       // word(lower) -> { us, uk }
const phoneticFilling = new Set();     // 正在补全的 word(lower)
const phoneticRetry = new Map();       // word(lower) -> { count, nextAt }
const PHONETIC_MAX_RETRY = 4;          // 单个词最多重试次数（跨巡检）
const PHONETIC_CONCURRENCY = 4;        // 并发抓取数

function canRetryPhonetic(key) {
  const r = phoneticRetry.get(key);
  if (!r) return true;
  if (r.count >= PHONETIC_MAX_RETRY) return false;
  return Date.now() >= r.nextAt;
}

function markPhoneticFail(key) {
  const r = phoneticRetry.get(key) || { count: 0, nextAt: 0 };
  r.count += 1;
  // 退避：3 分钟起，逐次翻倍，最长 30 分钟
  const delay = Math.min(30 * 60 * 1000, 3 * 60 * 1000 * Math.pow(2, r.count - 1));
  r.nextAt = Date.now() + delay;
  phoneticRetry.set(key, r);
}

// 词组分词：去括号、去标点，按空格/连字符切分
function tokenizePhrase(text) {
  return String(text || '')
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/[^A-Za-z\- ]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length >= 2);
}

async function queryYoudaoPhonetic(key) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(key)}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    if (!resp.ok) return { us: '', uk: '' };

    const data = await resp.json();
    const entry = data && data.ec && Array.isArray(data.ec.word) ? data.ec.word[0] : null;
    return {
      us: (entry && (entry.usphone || entry.phone)) || '',
      uk: (entry && entry.ukphone) || ''
    };
  } catch (e) {
    return { us: '', uk: '' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 查询音标
 * 1) 有道返回整词/整词组音标
 * 2) 词组查不到时，逐词查音标再拼接（zero error → /ˈzɪəroʊ/ + /ˈerər/）
 * 3) 失败按退避策略重试，不再永久拉黑
 */
async function fetchPhonetic(word) {
  const key = String(word || '').trim().toLowerCase();
  if (!key) return { us: '', uk: '' };
  if (phoneticCache.has(key)) return phoneticCache.get(key);
  if (!canRetryPhonetic(key)) return { us: '', uk: '' };

  const direct = await queryYoudaoPhonetic(key);
  if (direct.us || direct.uk) {
    phoneticCache.set(key, direct);
    phoneticRetry.delete(key);
    return direct;
  }

  // 词组兜底：逐词合成
  const tokens = tokenizePhrase(key);
  if (tokens.length >= 2) {
    const usParts = [];
    const ukParts = [];
    for (const t of tokens) {
      const p = await fetchPhonetic(t);
      if (p.us) usParts.push(p.us);
      if (p.uk) ukParts.push(p.uk);
    }
    // 至少一半的词有音标才认为可用
    if (usParts.length >= Math.ceil(tokens.length / 2) || ukParts.length >= Math.ceil(tokens.length / 2)) {
      const composed = { us: usParts.join(' '), uk: ukParts.join(' ') };
      phoneticCache.set(key, composed);
      phoneticRetry.delete(key);
      return composed;
    }
  }

  markPhoneticFail(key);
  return { us: '', uk: '' };
}

// 后台并发补全：不阻塞请求
async function fillPhoneticsAsync(words) {
  const targets = (words || []).filter(w =>
    w && w.word && !phoneticFilling.has(String(w.word).toLowerCase())
  );
  if (targets.length === 0) return;

  targets.forEach(w => phoneticFilling.add(String(w.word).toLowerCase()));
  try {
    const queue = [...targets];
    const worker = async () => {
      while (queue.length > 0) {
        const w = queue.shift();
        const p = await fetchPhonetic(w.word);
        if (p.us || p.uk) {
          getDb().run('UPDATE words SET us_phone = ?, uk_phone = ? WHERE id = ?',
            [p.us || '', p.uk || '', w.id]);
        }
      }
    };
    const size = Math.min(PHONETIC_CONCURRENCY, queue.length);
    await Promise.all(Array.from({ length: size }, () => worker()));
    saveDatabase();
  } finally {
    targets.forEach(w => phoneticFilling.delete(String(w.word).toLowerCase()));
  }
}

// 找出缺音标的词并在后台补全
function schedulePhoneticFill(groupId) {
  try {
    const rows = groupId
      ? query("SELECT id, word FROM words WHERE group_id = ? AND (us_phone IS NULL OR us_phone = '')", [groupId])
      : query("SELECT id, word FROM words WHERE us_phone IS NULL OR us_phone = ''");
    if (rows.length > 0) fillPhoneticsAsync(rows);
  } catch (e) {
    console.warn('音标补全调度失败:', e.message);
  }
}

// ============== 用户认证 ==============

app.post('/api/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });
  if (username.length < 2 || username.length > 20) return res.status(400).json({ error: '用户名长度应在 2-20 之间' });
  if (password.length < 4) return res.status(400).json({ error: '密码至少 4 位' });

  try {
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync(password, 10);
    // 库中还没有任何管理员时，第一个注册者自动成为管理员
    const adminCount = queryOne("SELECT COUNT(*) as c FROM users WHERE role = 'admin'");
    const role = (!adminCount || adminCount.c === 0) ? 'admin' : 'user';
    const id = runInsert('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
      [username, hash, role]);
    const token = signToken(id);
    res.json({ token, userId: id, username, role });
  } catch (e) {
    if (String(e).includes('UNIQUE') || String(e).includes('UNIQUE constraint')) {
      return res.status(400).json({ error: '用户名已存在' });
    }
    console.error(e);
    res.status(500).json({ error: '注册失败' });
  }
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });

  try {
    const bcrypt = require('bcryptjs');
    const row = queryOne('SELECT * FROM users WHERE username = ?', [username]);
    if (!row) return res.status(401).json({ error: '用户名或密码错误' });
    const ok = bcrypt.compareSync(password, row.password_hash);
    if (!ok) return res.status(401).json({ error: '用户名或密码错误' });
    const token = signToken(row.id);
    res.json({ token, userId: row.id, username: row.username, role: row.role || 'user' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: '登录失败' });
  }
});

// 当前登录用户信息（含角色）
app.get('/api/me', auth, (req, res) => {
  const u = queryOne('SELECT id, username, role, created_at FROM users WHERE id = ?', [req.userId]);
  if (!u) return res.status(401).json({ error: '用户不存在' });
  res.json(u);
});

// ============== 账号管理（仅管理员） ==============

app.get('/api/users', auth, requireAdmin, (req, res) => {
  const users = query('SELECT id, username, role, created_at FROM users ORDER BY id ASC');
  res.json(users);
});

app.post('/api/users/:id/role', auth, requireAdmin, (req, res) => {
  const targetId = Number(req.params.id);
  const role = req.body && req.body.role;
  if (!['admin', 'user'].includes(role)) return res.status(400).json({ error: '角色只能是 admin 或 user' });

  const target = queryOne('SELECT id, username, role FROM users WHERE id = ?', [targetId]);
  if (!target) return res.status(404).json({ error: '用户不存在' });

  if (target.role === 'admin' && role === 'user') {
    const admins = queryOne("SELECT COUNT(*) as c FROM users WHERE role = 'admin'");
    if (!admins || admins.c <= 1) return res.status(400).json({ error: '至少要保留一个管理员' });
  }

  run('UPDATE users SET role = ? WHERE id = ?', [role, targetId]);
  res.json({ ok: true, id: targetId, role });
});

// ============== 阶段 / 学科（后台配置，登录可读，管理员增删改） ==============

app.get('/api/stages', auth, (req, res) => {
  res.json(query('SELECT * FROM stages ORDER BY sort ASC, id ASC'));
});

app.post('/api/stages', auth, requireAdmin, (req, res) => {
  const key = String(req.body.key || '').trim();
  const name = String(req.body.name || '').trim();
  if (!key || !name) return res.status(400).json({ error: '阶段 key 和名称不能为空' });
  if (!/^[a-z0-9-]+$/.test(key)) return res.status(400).json({ error: 'key 只能用小写字母、数字和连字符' });
  if (queryOne('SELECT id FROM stages WHERE key = ?', [key]))
    return res.status(400).json({ error: '阶段 key 已存在' });
  const id = runInsert('INSERT INTO stages (key, name, icon, sort) VALUES (?, ?, ?, ?)',
    [key, name, req.body.icon || '🎓', Number(req.body.sort) || 0]);
  res.json({ id, key, name });
});

app.put('/api/stages/:id', auth, requireAdmin, (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '名称不能为空' });
  const cnt = runCheck(
    'UPDATE stages SET name = ?, icon = COALESCE(?, icon), sort = COALESCE(?, sort) WHERE id = ?',
    [name, req.body.icon || null, req.body.sort != null ? Number(req.body.sort) : null, req.params.id]);
  if (cnt === 0) return res.status(404).json({ error: '阶段不存在' });
  res.json({ ok: true });
});

app.delete('/api/stages/:id', auth, requireAdmin, (req, res) => {
  const stage = queryOne('SELECT * FROM stages WHERE id = ?', [req.params.id]);
  if (!stage) return res.status(404).json({ error: '阶段不存在' });
  const c = queryOne('SELECT COUNT(*) AS c FROM subjects WHERE stage_key = ?', [stage.key]);
  if (c && Number(c.c) > 0) return res.status(400).json({ error: `该阶段下还有 ${c.c} 个学科，请先清空` });
  run('DELETE FROM stages WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

app.get('/api/subjects', auth, (req, res) => {
  const where = [];
  const params = [];
  if (req.query.stage) { where.push('stage_key = ?'); params.push(req.query.stage); }
  res.json(query(
    `SELECT * FROM subjects ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY stage_key, sort ASC, id ASC`,
    params));
});

app.post('/api/subjects', auth, requireAdmin, (req, res) => {
  const stageKey = String(req.body.stage_key || '').trim();
  const key = String(req.body.key || '').trim();
  const name = String(req.body.name || '').trim();
  if (!stageKey || !key || !name) return res.status(400).json({ error: '阶段、学科 key 和名称不能为空' });
  if (!/^[a-z0-9-]+$/.test(key)) return res.status(400).json({ error: 'key 只能用小写字母、数字和连字符' });
  if (!queryOne('SELECT id FROM stages WHERE key = ?', [stageKey]))
    return res.status(400).json({ error: '阶段不存在' });
  if (queryOne('SELECT id FROM subjects WHERE stage_key = ? AND key = ?', [stageKey, key]))
    return res.status(400).json({ error: '该阶段下已存在此学科 key' });
  const id = runInsert('INSERT INTO subjects (stage_key, key, name, icon, sort, syllabus_code) VALUES (?, ?, ?, ?, ?, ?)',
    [stageKey, key, name, req.body.icon || '📘', Number(req.body.sort) || 0,
      String(req.body.syllabus_code || '').trim()]);
  res.json({ id, stage_key: stageKey, key, name, syllabus_code: String(req.body.syllabus_code || '').trim() });
});

app.put('/api/subjects/:id', auth, requireAdmin, (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '名称不能为空' });
  const cnt = runCheck(
    'UPDATE subjects SET name = ?, icon = COALESCE(?, icon), sort = COALESCE(?, sort), syllabus_code = ? WHERE id = ?',
    [name, req.body.icon || null, req.body.sort != null ? Number(req.body.sort) : null,
      String(req.body.syllabus_code || '').trim(), req.params.id]);
  if (cnt === 0) return res.status(404).json({ error: '学科不存在' });
  res.json({ ok: true });
});

app.delete('/api/subjects/:id', auth, requireAdmin, (req, res) => {
  const s = queryOne('SELECT * FROM subjects WHERE id = ?', [req.params.id]);
  if (!s) return res.status(404).json({ error: '学科不存在' });
  const c = queryOne('SELECT COUNT(*) AS c FROM groups WHERE stage = ? AND subject = ?', [s.stage_key, s.key]);
  if (c && Number(c.c) > 0) return res.status(400).json({ error: `该学科下还有 ${c.c} 个分组，请先清空` });
  run('DELETE FROM subjects WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// ============== 词汇组管理 ==============

// 词库共享：所有登录用户看到同一份分组
app.get('/api/groups', auth, (req, res) => {
  const where = [];
  const params = [];
  if (req.query.stage) { where.push('g.stage = ?'); params.push(req.query.stage); }
  if (req.query.subject) { where.push('g.subject = ?'); params.push(req.query.subject); }
  if (req.query.category) { where.push('g.category = ?'); params.push(req.query.category); }

  const groups = query(`
    SELECT g.*, COUNT(w.id) as word_count
    FROM groups g
    LEFT JOIN words w ON w.group_id = g.id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    GROUP BY g.id
    ORDER BY g.created_at DESC
  `, params);
  res.json(groups);
});

app.post('/api/groups', auth, requireAdmin, (req, res) => {
  const { name, description } = req.body;
  const stage = req.body.stage || 'igcse';
  const subject = req.body.subject || 'igcse';
  const category = req.body.category || 'vocab';
  if (!name) return res.status(400).json({ error: '分组名称不能为空' });
  const id = runInsert(
    'INSERT INTO groups (user_id, name, description, stage, subject, category) VALUES (?, ?, ?, ?, ?, ?)',
    [req.userId, name, description || '', stage, subject, category]);
  res.json({ id, name, description, stage, subject, category });
});

app.delete('/api/groups/:id', auth, requireAdmin, (req, res) => {
  const cnt = runCheck('DELETE FROM groups WHERE id = ?', [req.params.id]);
  if (cnt === 0) return res.status(404).json({ error: '分组不存在' });
  res.json({ ok: true });
});

app.put('/api/groups/:id', auth, requireAdmin, (req, res) => {
  const { name, description } = req.body;
  const stage = req.body.stage;
  const subject = req.body.subject;
  const category = req.body.category;
  const cnt = stage || subject || category
    ? runCheck(`
        UPDATE groups SET name = ?, description = ?,
          stage = COALESCE(?, stage), subject = COALESCE(?, subject), category = COALESCE(?, category)
        WHERE id = ?`,
        [name, description || '', stage || null, subject || null, category || null, req.params.id])
    : runCheck('UPDATE groups SET name = ?, description = ? WHERE id = ?',
      [name, description || '', req.params.id]);
  if (cnt === 0) return res.status(404).json({ error: '分组不存在' });
  res.json({ ok: true });
});

// ============== 词汇管理 ==============

app.get('/api/groups/:id/words', auth, (req, res) => {
  const groupId = req.params.id;
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return res.status(404).json({ error: '分组不存在' });

  const words = query(`
    SELECT w.*, lr.level, lr.correct_count, lr.wrong_count, lr.last_reviewed, lr.next_review, lr.mastered
    FROM words w
    LEFT JOIN learning_records lr ON lr.word_id = w.id AND lr.user_id = ?
    WHERE w.group_id = ?
    ORDER BY w.id ASC
  `, [req.userId, groupId]);

  // 缺音标的词在后台补全，不阻塞本次返回
  schedulePhoneticFill(groupId);

  res.json(words);
});

// 批量导入词汇
// 格式: word@english_def<br>chinese_def
app.post('/api/groups/:id/words/import', auth, requireAdmin, (req, res) => {
  const groupId = req.params.id;
  const { text } = req.body;
  const kind = req.body.kind || 'vocab';
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  if (!text) return res.status(400).json({ error: '内容不能为空' });

  const lines = text.split(/\r?\n/).filter(l => l.trim());
  let success = 0, failed = 0, skipped = 0;

  // 组内去重：重复单词（忽略大小写）跳过，避免同一文件导入两次条目翻倍
  const seen = new Set(
    query('SELECT LOWER(word) AS w FROM words WHERE group_id = ?', [groupId]).map(r => r.w));

  for (const line of lines) {
    try {
      const atIdx = line.indexOf('@');
      if (atIdx < 0) { failed++; continue; }
      const word = line.substring(0, atIdx).trim();
      const rest = line.substring(atIdx + 1);
      const brIdx = rest.toLowerCase().indexOf('<br>');
      let englishDef, chineseDef;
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

      const wordId = runInsert('INSERT INTO words (group_id, word, english_def, chinese_def, kind) VALUES (?, ?, ?, ?, ?)',
        [groupId, word, englishDef, chineseDef, kind]);
      run('INSERT OR IGNORE INTO learning_records (user_id, word_id) VALUES (?, ?)', [req.userId, wordId]);
      success++;
    } catch (e) {
      failed++;
    }
  }

  // 导入完成后后台补全音标
  schedulePhoneticFill(groupId);

  res.json({ success, skipped, failed });
});

app.post('/api/groups/:id/words', auth, requireAdmin, (req, res) => {
  const groupId = req.params.id;
  const { word, englishDef, chineseDef } = req.body;
  const kind = req.body.kind || 'vocab';
  const code = req.body.code || '';
  const theme = req.body.theme || '';
  const tier = req.body.tier || '';
  const isSyllabus = req.body.isSyllabus ? 1 : 0;
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  if (!word) return res.status(400).json({ error: '单词不能为空' });

  const id = runInsert('INSERT INTO words (group_id, word, english_def, chinese_def, kind, code, theme, tier, is_syllabus) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [groupId, word, englishDef || '', chineseDef || '', kind, code, theme, tier, isSyllabus]);
  run('INSERT OR IGNORE INTO learning_records (user_id, word_id) VALUES (?, ?)', [req.userId, id]);
  fillPhoneticsAsync([{ id, word }]);
  res.json({ id, word, englishDef, chineseDef });
});

app.put('/api/words/:id', auth, requireAdmin, (req, res) => {
  const { word, englishDef, chineseDef } = req.body;
  const kind = req.body.kind || 'vocab';
  const code = req.body.code || '';
  const theme = req.body.theme || '';
  const tier = req.body.tier || '';
  const isSyllabus = req.body.isSyllabus ? 1 : 0;
  const w = queryOne('SELECT * FROM words WHERE id = ?', [req.params.id]);
  if (!w) return res.status(404).json({ error: '词汇不存在' });
  run('UPDATE words SET word=?, english_def=?, chinese_def=?, kind=?, code=?, theme=?, tier=?, is_syllabus=?, us_phone=?, uk_phone=? WHERE id=?',
    [word, englishDef, chineseDef, kind, code, theme, tier, isSyllabus, '', '', req.params.id]);
  if (word && word.toLowerCase() !== String(w.word).toLowerCase()) {
    fillPhoneticsAsync([{ id: Number(req.params.id), word }]);
  }
  res.json({ ok: true });
});

app.delete('/api/words/:id', auth, requireAdmin, (req, res) => {
  const w = queryOne('SELECT id FROM words WHERE id = ?', [req.params.id]);
  if (!w) return res.status(404).json({ error: '词汇不存在' });
  run('DELETE FROM learning_records WHERE word_id = ?', [req.params.id]);
  run('DELETE FROM words WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// ============== 大纲自动导入（按学科 syllabus_code，不依赖当前分组） ==============
// body: { subject_id 或 stage_key+subject_key, items: [{term, english_def, chinese_def, code, theme, tier}] }
app.post('/api/syllabus/import', auth, requireAdmin, (req, res) => {
  const body = req.body || {};
  let subject = null;
  if (body.subject_id) {
    subject = queryOne('SELECT * FROM subjects WHERE id = ?', [body.subject_id]);
  } else if (body.stage_key && body.subject_key) {
    subject = queryOne('SELECT * FROM subjects WHERE stage_key = ? AND key = ?',
      [body.stage_key, body.subject_key]);
  }
  if (!subject) return res.status(404).json({ error: '学科不存在' });
  if (!subject.syllabus_code) return res.status(400).json({ error: '该学科未配置学科代码' });

  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return res.status(400).json({ error: '缺少大纲数据（items）' });
  const category = body.category === 'vocab' ? 'vocab' : 'knowledge';

  // 自动建（或取）大纲分组（知识点 / 大纲词汇）
  let grp = queryOne(
    `SELECT * FROM groups WHERE stage=? AND subject=? AND category=? AND name LIKE '大纲%' ORDER BY id LIMIT 1`,
    [subject.stage_key, subject.key, category]);
  let groupId;
  if (grp) {
    groupId = grp.id;
  } else {
    const catName = category === 'knowledge' ? '知识点' : '大纲词汇';
    const name = `大纲${subject.name}${subject.syllabus_code ? ' ' + subject.syllabus_code : ''}·${catName}`;
    groupId = runInsert(
      'INSERT INTO groups (user_id, name, description, stage, subject, category) VALUES (?, ?, ?, ?, ?, ?)',
      [req.userId, name, '来自 Cambridge 大纲自动导入', subject.stage_key, subject.key, category]);
  }

  // 去重 key：word 小写 + 层级（tier），同标题 Core/Extended 各保留一条
  const seen = new Set(
    query('SELECT LOWER(word) AS w, LOWER(COALESCE(tier,\'\')) AS t FROM words WHERE group_id = ?', [groupId])
      .map(r => r.w + '|' + r.t));
  let inserted = 0, skipped = 0;
  for (const it of items) {
    const term = String(it.term || it.word || '').trim();
    const en = String(it.english_def || '').trim();
    const cn = String(it.chinese_def || '').trim();
    const tier = String(it.tier || '').trim();
    if (!term || !en) continue;
    const lower = term.toLowerCase() + '|' + tier.toLowerCase();
    if (seen.has(lower)) { skipped++; continue; }
    seen.add(lower);
    runInsert(
      `INSERT INTO words (group_id, word, english_def, chinese_def, kind, code, theme, tier, is_syllabus)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [groupId, term, en, cn, category, it.code || '', it.theme || '', it.tier || '']);
    inserted++;
  }
  // 为当前账号补齐学习记录
  run('INSERT OR IGNORE INTO learning_records (user_id, word_id) SELECT ?, id FROM words WHERE group_id = ?',
    [req.userId, groupId]);

  res.json({ ok: true, group_id: groupId, inserted, skipped });
});

// ============== 学习/复习 ==============

// 错词本：错过、未掌握、且连续答对不足 3 次的词
app.get('/api/mistakes', auth, (req, res) => {
  const rows = query(`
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
  `, [req.userId]);
  res.json(rows);
});

// 待复习：共享词库中、该用户未掌握的词（含从未学过的词）
app.get('/api/review/due', auth, (req, res) => {
  const now = new Date().toISOString();
  const rows = query(`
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
  `, [req.userId, now]);
  res.json(rows);
});

app.post('/api/review/submit', auth, (req, res) => {
  const { wordId, isCorrect } = req.body;
  if (typeof isCorrect !== 'boolean') return res.status(400).json({ error: 'isCorrect 必须是 true 或 false' });

  const word = queryOne('SELECT id FROM words WHERE id = ?', [wordId]);
  if (!word) return res.status(404).json({ error: '单词不存在' });

  // 首次学习该词时自动建记录
  let row = queryOne('SELECT * FROM learning_records WHERE user_id = ? AND word_id = ?',
    [req.userId, wordId]);
  if (!row) {
    run('INSERT OR IGNORE INTO learning_records (user_id, word_id, level) VALUES (?, ?, 0)',
      [req.userId, wordId]);
    row = queryOne('SELECT * FROM learning_records WHERE user_id = ? AND word_id = ?',
      [req.userId, wordId]);
  }

  const newLevel = updateLevel(row.level, isCorrect);
  const mastered = newLevel >= 8 ? 1 : 0;
  const nextReview = getNextReviewTime(newLevel);
  const now = new Date().toISOString();
  // 错词本移出规则：连续答对 3 次
  const newStreak = isCorrect ? (row.mistake_streak || 0) + 1 : 0;

  run(`
    UPDATE learning_records
    SET level = ?,
        correct_count = correct_count + ?,
        wrong_count = wrong_count + ?,
        mistake_streak = ?,
        last_reviewed = ?,
        next_review = ?,
        mastered = ?
    WHERE user_id = ? AND word_id = ?
  `, [newLevel, isCorrect ? 1 : 0, isCorrect ? 0 : 1, newStreak, now, nextReview, mastered, req.userId, wordId]);

  res.json({ level: newLevel, nextReview, mastered, mistakeStreak: newStreak });
});

app.post('/api/review/reset/:wordId', auth, (req, res) => {
  run(`
    UPDATE learning_records
    SET level = 0, correct_count = 0, wrong_count = 0,
        last_reviewed = NULL, next_review = NULL, mastered = 0
    WHERE user_id = ? AND word_id = ?
  `, [req.userId, req.params.wordId]);
  res.json({ ok: true });
});

app.get('/api/stats', auth, (req, res) => {
  const now = new Date().toISOString();

  // 总词量来自共享词库；掌握/对错来自本账号的学习记录
  const totals = queryOne('SELECT COUNT(*) as c FROM words') || { c: 0 };
  const records = queryOne(`
    SELECT
      COALESCE(SUM(CASE WHEN mastered = 1 THEN 1 ELSE 0 END), 0) as masteredWords,
      COALESCE(SUM(correct_count), 0) as totalCorrect,
      COALESCE(SUM(wrong_count), 0) as totalWrong
    FROM learning_records WHERE user_id = ?
  `, [req.userId]) || {};
  const due = queryOne(`
    SELECT COUNT(*) as c
    FROM words w
    LEFT JOIN learning_records lr ON lr.word_id = w.id AND lr.user_id = ?
    WHERE COALESCE(lr.mastered, 0) = 0
      AND (lr.next_review IS NULL OR lr.next_review <= ?)
  `, [req.userId, now]) || { c: 0 };
  const mistakes = queryOne(`
    SELECT COUNT(*) as c FROM learning_records
    WHERE user_id = ?
      AND wrong_count > 0
      AND COALESCE(mastered, 0) = 0
      AND COALESCE(mistake_streak, 0) < 3
  `, [req.userId]) || { c: 0 };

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

  res.json({ ...stats, accuracy });
});

// ============== 出词顺序与起始页（与线上版一致） ==============

// 续学进度：每个用户 + 分组各一份
app.get('/api/groups/:id/progress', auth, (req, res) => {
  const row = queryOne(
    'SELECT order_mode, last_word_id FROM study_progress WHERE user_id = ? AND group_id = ?',
    [req.userId, req.params.id]);
  res.json({
    order_mode: row && row.order_mode === 'order' ? 'order' : 'random',
    last_word_id: row && row.last_word_id != null ? Number(row.last_word_id) : null
  });
});

app.put('/api/groups/:id/progress', auth, (req, res) => {
  const mode = req.body.order_mode === 'order' ? 'order' : 'random';
  const lastWordId = req.body.last_word_id != null && req.body.last_word_id !== ''
    ? Number(req.body.last_word_id) : null;
  const groupId = req.params.id;

  const old = queryOne('SELECT id, last_word_id FROM study_progress WHERE user_id = ? AND group_id = ?',
    [req.userId, groupId]);
  if (old) {
    run('UPDATE study_progress SET order_mode = ?, last_word_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [mode, lastWordId == null ? old.last_word_id : lastWordId, old.id]);
  } else {
    run('INSERT INTO study_progress (user_id, group_id, order_mode, last_word_id) VALUES (?, ?, ?, ?)',
      [req.userId, groupId, mode, lastWordId]);
  }
  res.json({ ok: true, order_mode: mode, last_word_id: lastWordId });
});

const GAME_MODES = ['flashcard', 'spelling', 'choice'];

// 管理员设置的起始页（全组共享）
app.get('/api/groups/:id/mode-config', auth, (req, res) => {
  const map = {};
  GAME_MODES.forEach(m => { map[m] = 1; });
  query('SELECT mode, start_page FROM mode_config WHERE group_id = ?', [req.params.id])
    .forEach(r => { if (GAME_MODES.includes(r.mode)) map[r.mode] = Number(r.start_page) || 1; });
  res.json(map);
});

app.put('/api/groups/:id/mode-config', auth, requireAdmin, (req, res) => {
  const mode = req.body.mode;
  if (!GAME_MODES.includes(mode)) return res.status(400).json({ error: '无效的模式' });
  const page = Math.max(1, Number(req.body.start_page) || 1);
  const groupId = req.params.id;
  const old = queryOne('SELECT id FROM mode_config WHERE group_id = ? AND mode = ?', [groupId, mode]);
  if (old) run('UPDATE mode_config SET start_page = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [page, old.id]);
  else run('INSERT INTO mode_config (group_id, mode, start_page) VALUES (?, ?, ?)', [groupId, mode, page]);
  res.json({ ok: true, mode, start_page: page });
});

// 当前用户已确认采用的起始页
app.get('/api/groups/:id/mode-progress', auth, (req, res) => {
  const map = {};
  query('SELECT mode, start_page FROM user_mode_progress WHERE user_id = ? AND group_id = ?',
    [req.userId, req.params.id])
    .forEach(r => { map[r.mode] = Number(r.start_page) || 1; });
  res.json(map);
});

app.put('/api/groups/:id/mode-progress', auth, (req, res) => {
  const mode = req.body.mode;
  if (!GAME_MODES.includes(mode)) return res.status(400).json({ error: '无效的模式' });
  const page = Math.max(1, Number(req.body.start_page) || 1);
  const groupId = req.params.id;
  const old = queryOne('SELECT id FROM user_mode_progress WHERE user_id = ? AND group_id = ? AND mode = ?',
    [req.userId, groupId, mode]);
  if (old) run('UPDATE user_mode_progress SET start_page = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [page, old.id]);
  else run('INSERT INTO user_mode_progress (user_id, group_id, mode, start_page) VALUES (?, ?, ?, ?)',
    [req.userId, groupId, mode, page]);
  res.json({ ok: true, mode, start_page: page });
});

// ============== 题库（阶段 3） / 考核（阶段 4） ==============

// 校验题目
function validateQuestionLocal(b) {
  const stem = String((b && b.stem) || '').trim();
  const optionA = String((b && b.option_a) || '').trim();
  const optionB = String((b && b.option_b) || '').trim();
  const optionC = String((b && b.option_c) || '').trim();
  const optionD = String((b && b.option_d) || '').trim();
  const answer = String((b && b.answer) || '').trim().toUpperCase();
  const explain = String((b && b.explain) || '').trim();
  if (!stem) return { error: '题干不能为空' };
  if (!optionA || !optionB) return { error: '选项 A、B 不能为空' };
  if (!optionC && optionD) return { error: '选项 D 需要先填写选项 C' };
  if (!['A', 'B', 'C', 'D'].includes(answer)) return { error: '正确答案必须是 A/B/C/D 之一' };
  if ((answer === 'C' || answer === 'D') && !optionC) return { error: '正确答案指向了未填写的选项' };
  if (answer === 'D' && !optionD) return { error: '正确答案指向了未填写的选项 D' };
  return { stem, option_a: optionA, option_b: optionB, option_c: optionC || null, option_d: optionD || null, answer, explain };
}

// 题库：题目列表（返回答案+解析，学习工具）
app.get('/api/groups/:id/questions', auth, (req, res) => {
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [req.params.id]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  res.json(query('SELECT * FROM questions WHERE group_id = ? ORDER BY id ASC', [req.params.id]));
});

// 添加题目
app.post('/api/groups/:id/questions', auth, requireAdmin, (req, res) => {
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [req.params.id]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  if (group.category !== 'question') return res.status(400).json({ error: '该分组不是题库分组' });
  const v = validateQuestionLocal(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const id = runInsert(
    'INSERT INTO questions (group_id, stem, option_a, option_b, option_c, option_d, answer, explain) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [group.id, v.stem, v.option_a, v.option_b, v.option_c, v.option_d, v.answer, v.explain]);
  res.json({ id, ...v });
});

// 批量导入题目：每行一题，| 分隔（题干|A|B|C|D|答案|解析）
app.post('/api/groups/:id/questions/import', auth, requireAdmin, (req, res) => {
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [req.params.id]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  if (group.category !== 'question') return res.status(400).json({ error: '该分组不是题库分组' });
  const text = String((req.body && req.body.text) || '');
  if (!text) return res.status(400).json({ error: '内容不能为空' });

  const lines = text.split(/\r?\n/).filter(l => l.trim());
  let success = 0, skipped = 0, failed = 0;
  const seen = new Set(
    query('SELECT LOWER(TRIM(stem)) AS s FROM questions WHERE group_id = ?', [group.id])
      .map(r => r.s)
  );

  for (const line of lines) {
    const parts = line.split('|');
    if (parts.length < 3) { failed++; continue; }
    const v = validateQuestionLocal({
      stem: parts[0], option_a: parts[1], option_b: parts[2],
      option_c: parts[3], option_d: parts[4], answer: parts[5],
      explain: parts.slice(6).join('|')
    });
    if (v.error) { failed++; continue; }
    const key = String(v.stem).toLowerCase();
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    runInsert(
      'INSERT INTO questions (group_id, stem, option_a, option_b, option_c, option_d, answer, explain) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [group.id, v.stem, v.option_a, v.option_b, v.option_c, v.option_d, v.answer, v.explain]);
    success++;
  }
  res.json({ success, skipped, failed });
});

// 编辑题目
app.put('/api/questions/:id', auth, requireAdmin, (req, res) => {
  const q = queryOne('SELECT * FROM questions WHERE id = ?', [req.params.id]);
  if (!q) return res.status(404).json({ error: '题目不存在' });
  const v = validateQuestionLocal(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  run('UPDATE questions SET stem = ?, option_a = ?, option_b = ?, option_c = ?, option_d = ?, answer = ?, explain = ? WHERE id = ?',
    [v.stem, v.option_a, v.option_b, v.option_c, v.option_d, v.answer, v.explain, q.id]);
  res.json({ ok: true });
});

// 删除题目
app.delete('/api/questions/:id', auth, requireAdmin, (req, res) => {
  const cnt = runCheck('DELETE FROM questions WHERE id = ?', [req.params.id]);
  if (cnt === 0) return res.status(404).json({ error: '题目不存在' });
  res.json({ ok: true });
});

// 考核：建卷
app.post('/api/groups/:id/exams', auth, requireAdmin, (req, res) => {
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [req.params.id]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  if (group.category !== 'exam') return res.status(400).json({ error: '该分组不是考核分组' });
  const name = String((req.body && req.body.name) || '').trim();
  if (!name) return res.status(400).json({ error: '卷名不能为空' });
  const count = Math.max(1, Number(req.body && req.body.question_count) || 10);
  const minutes = Math.max(1, Number(req.body && req.body.time_limit_minutes) || 15);
  const id = runInsert(
    'INSERT INTO exams (group_id, name, question_count, time_limit_minutes) VALUES (?, ?, ?, ?)',
    [group.id, name, count, minutes]);
  res.json({ id, name, question_count: count, time_limit_minutes: minutes });
});

// 试卷列表（含当前账号最佳成绩）
app.get('/api/groups/:id/exams', auth, (req, res) => {
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [req.params.id]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  const rows = query('SELECT * FROM exams WHERE group_id = ? ORDER BY id ASC', [req.params.id]);
  const mine = query(
    'SELECT e.id AS exam_id, er.score, er.total, er.finished_at FROM exam_records er JOIN exams e ON e.id = er.exam_id WHERE er.user_id = ?',
    [req.userId]);
  const best = new Map();
  mine.forEach(r => {
    const cur = best.get(r.exam_id);
    if (!cur || Number(r.score) > Number(cur.score)) best.set(r.exam_id, r);
  });
  res.json(rows.map(e => {
    const b = best.get(Number(e.id));
    return { ...e, question_count: Number(e.question_count) || 0, time_limit_minutes: Number(e.time_limit_minutes) || 0,
      my_best_score: b ? Number(b.score) : null, my_best_total: b ? Number(b.total) : null, my_best_at: b ? b.finished_at : null };
  }));
});

// 编辑试卷
app.put('/api/exams/:id', auth, requireAdmin, (req, res) => {
  const exam = queryOne('SELECT * FROM exams WHERE id = ?', [req.params.id]);
  if (!exam) return res.status(404).json({ error: '试卷不存在' });
  const name = String((req.body && req.body.name) || '').trim();
  if (!name) return res.status(400).json({ error: '卷名不能为空' });
  const count = Math.max(1, Number(req.body && req.body.question_count) || exam.question_count);
  const minutes = Math.max(1, Number(req.body && req.body.time_limit_minutes) || exam.time_limit_minutes);
  run('UPDATE exams SET name = ?, question_count = ?, time_limit_minutes = ? WHERE id = ?', [name, count, minutes, exam.id]);
  res.json({ ok: true });
});

// 删除试卷（连带答卷）
app.delete('/api/exams/:id', auth, requireAdmin, (req, res) => {
  const exam = queryOne('SELECT * FROM exams WHERE id = ?', [req.params.id]);
  if (!exam) return res.status(404).json({ error: '试卷不存在' });
  run('DELETE FROM exam_records WHERE exam_id = ?', [exam.id]);
  run('DELETE FROM exams WHERE id = ?', [exam.id]);
  res.json({ ok: true });
});

// 抽题工具：同 stage+subject 下所有题库分组的题目
function questionPool(group) {
  const qGroups = query('SELECT id FROM groups WHERE stage = ? AND subject = ? AND category = ?', [group.stage, group.subject, 'question']);
  let pool = [];
  for (const g of qGroups) pool = pool.concat(query('SELECT * FROM questions WHERE group_id = ?', [g.id]));
  return pool;
}

function shuffleArr(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 开始考试：随机抽题（不含答案）
app.post('/api/exams/:id/start', auth, (req, res) => {
  const exam = queryOne('SELECT * FROM exams WHERE id = ?', [req.params.id]);
  if (!exam) return res.status(404).json({ error: '试卷不存在' });
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [exam.group_id]);
  if (!group) return res.status(404).json({ error: '试卷分组不存在' });
  const pool = questionPool(group);
  if (!pool.length) return res.status(400).json({ error: '该学科下还没有题库题目' });
  const count = Math.min(Number(exam.question_count) || 10, pool.length);
  const picked = shuffleArr(pool).slice(0, count);
  res.json({
    exam_id: Number(exam.id), name: exam.name, time_limit_minutes: Number(exam.time_limit_minutes) || 15,
    questions: picked.map(q => ({ id: q.id, stem: q.stem, option_a: q.option_a, option_b: q.option_b, option_c: q.option_c, option_d: q.option_d }))
  });
});

// 交卷：后端判分
app.post('/api/exams/:id/submit', auth, (req, res) => {
  const exam = queryOne('SELECT * FROM exams WHERE id = ?', [req.params.id]);
  if (!exam) return res.status(404).json({ error: '试卷不存在' });
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [exam.group_id]);
  const pool = questionPool(group);
  const qMap = new Map(pool.map(q => [Number(q.id), q]));
  const answers = (req.body && req.body.answers) || {};
  const startedAt = (req.body && req.body.started_at) || null;
  let score = 0, total = 0;
  const detail = [];
  for (const [qidStr, ans] of Object.entries(answers || {})) {
    const q = qMap.get(Number(qidStr));
    if (!q) continue;
    total++;
    const correct = String(ans).trim().toUpperCase() === String(q.answer).trim().toUpperCase();
    if (correct) score++;
    detail.push({ question_id: Number(qidStr), stem: q.stem, answer: String(q.answer), chosen: String(ans || ''), correct, explain: q.explain || '' });
  }
  const recordId = runInsert(
    'INSERT INTO exam_records (exam_id, user_id, score, total, answers, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [exam.id, req.userId, score, total, JSON.stringify(answers || {}), startedAt, new Date().toISOString()]);
  res.json({ ok: true, record_id: recordId, score, total, percent: total ? Math.round((score / total) * 100) : 0, detail });
});

// 某卷历史成绩
app.get('/api/exams/:id/records', auth, (req, res) => {
  res.json(query('SELECT id, score, total, started_at, finished_at FROM exam_records WHERE exam_id = ? AND user_id = ? ORDER BY id DESC LIMIT 20',
    [req.params.id, req.userId]));
});

// ============== 数据导出 / 导入（JSON v3） ==============

const IO_VERSION = 3;
const MAX_GROUPS = 200;
const MAX_WORDS = 20000;

// 阶段/学科归一化：旧数据无 stage 默认 igcse；英文(english)并入 IGCSE 英语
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

// 兼容旧客户端：没有 data 包装时，body 本身就是备份内容，且按替换模式处理
function parsePayload(body) {
  const hasData = !!(body && body.data && typeof body.data === 'object');
  const data = hasData ? body.data : body;
  let mode = body && body.mode;
  if (mode !== 'merge' && mode !== 'replace') mode = hasData ? 'merge' : 'replace';
  return { data, mode };
}

// 导出全库或单个分组（含当前账号的学习进度）
function buildExport(userId, scope, groupId) {
  const user = queryOne('SELECT username FROM users WHERE id = ?', [userId]);
  let groups;
  if (scope === 'group') {
    groups = query('SELECT * FROM groups WHERE id = ?', [groupId]);
    if (!groups.length) return null;
  } else {
    groups = query('SELECT * FROM groups ORDER BY id');
  }
  const groupIds = new Set(groups.map(g => Number(g.id)));

  const words = scope === 'group'
    ? query('SELECT * FROM words WHERE group_id = ? ORDER BY id', [groupId])
    : query('SELECT * FROM words ORDER BY group_id, id');
  const wordIds = new Set(words.map(w => Number(w.id)));

  const records = query('SELECT * FROM learning_records WHERE user_id = ?', [userId]);
  const study = query('SELECT * FROM study_progress WHERE user_id = ?', [userId]);
  const cfg = query('SELECT * FROM mode_config');
  const ump = query('SELECT * FROM user_mode_progress WHERE user_id = ?', [userId]);

  return {
    version: IO_VERSION,
    scope,
    exported_at: new Date().toISOString(),
    exported_by: user ? user.username : '',
    groups: groups.map(g => ({ ...g, ...normalizeStageSubject(g) })),
    stages: scope === 'group' ? [] : query('SELECT * FROM stages ORDER BY sort, id'),
    subjects: scope === 'group' ? [] : query('SELECT * FROM subjects ORDER BY stage_key, sort, id'),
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
      .map(r => ({ group_id: Number(r.group_id), mode: r.mode, start_page: Number(r.start_page) || 1 })),
    user_mode_progress: ump
      .filter(r => groupIds.has(Number(r.group_id)))
      .map(r => ({ group_id: Number(r.group_id), mode: r.mode, start_page: Number(r.start_page) || 1 })),
    // 题库 / 考核（阶段 3 / 4）
    questions: scope === 'group'
      ? query('SELECT * FROM questions WHERE group_id = ? ORDER BY id', [groupId])
      : query('SELECT * FROM questions ORDER BY group_id, id'),
    exams: scope === 'group'
      ? query('SELECT * FROM exams WHERE group_id = ? ORDER BY id', [groupId])
      : query('SELECT * FROM exams ORDER BY group_id, id'),
    exam_records: scope === 'group' ? [] : query('SELECT * FROM exam_records')
  };
}

app.get('/api/export', auth, requireAdmin, (req, res) => {
  const scope = req.query.scope === 'group' ? 'group' : 'full';
  if (scope === 'group' && !req.query.group_id) {
    return res.status(400).json({ error: '缺少 group_id' });
  }
  try {
    const data = buildExport(req.userId, scope, req.query.group_id);
    if (!data) return res.status(404).json({ error: '分组不存在' });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: '导出失败' });
  }
});

// 只导出当前账号的学习进度（含可读定位信息）
app.get('/api/export/progress', auth, (req, res) => {
  try {
    const user = queryOne('SELECT username FROM users WHERE id = ?', [req.userId]);
    const records = query(`
      SELECT g.stage, g.subject, g.category, g.name AS group_name, w.word,
             lr.level, lr.correct_count, lr.wrong_count, lr.last_reviewed,
             lr.next_review, lr.mastered, lr.mistake_streak
      FROM learning_records lr
      JOIN words w  ON w.id = lr.word_id
      JOIN groups g ON g.id = w.group_id
      WHERE lr.user_id = ?
      ORDER BY g.id, w.id
    `, [req.userId]);

    const study = query(`
      SELECT g.stage, g.subject, g.category, g.name AS group_name,
             sp.order_mode, w.word AS last_word
      FROM study_progress sp
      JOIN groups g ON g.id = sp.group_id
      LEFT JOIN words w ON w.id = sp.last_word_id
      WHERE sp.user_id = ?
    `, [req.userId]);

    const modes = query(`
      SELECT g.stage, g.subject, g.category, g.name AS group_name, ump.mode, ump.start_page
      FROM user_mode_progress ump
      JOIN groups g ON g.id = ump.group_id
      WHERE ump.user_id = ?
    `, [req.userId]);

    res.json({
      version: IO_VERSION,
      scope: 'progress',
      exported_at: new Date().toISOString(),
      exported_by: user ? user.username : '',
      records: records.map(r => ({
        ...normalizeStageSubject(r),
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
        ...normalizeStageSubject(r),
        category: r.category || 'vocab',
        group: r.group_name,
        order_mode: r.order_mode === 'order' ? 'order' : 'random',
        last_word: r.last_word || ''
      })),
      user_mode_progress: modes.map(r => ({
        ...normalizeStageSubject(r),
        category: r.category || 'vocab',
        group: r.group_name,
        mode: r.mode,
        start_page: Number(r.start_page) || 1
      }))
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: '导出进度失败' });
  }
});

// 预检：只统计，不写库
function analyzeImport(data, mode) {
  const scope = data && data.scope === 'group' ? 'group' : 'full';
  const groupsIn = Array.isArray(data && data.groups) ? data.groups : [];
  const wordsIn = Array.isArray(data && data.words) ? data.words : [];

  let groupsNew = 0, groupsMatched = 0, wordsNew = 0, wordsUpdated = 0;
  let willClearGroups = 0, willClearWords = 0;

  if (mode === 'replace' && scope === 'full') {
    const g = queryOne('SELECT COUNT(*) AS c FROM groups');
    const w = queryOne('SELECT COUNT(*) AS c FROM words');
    willClearGroups = g ? Number(g.c) : 0;
    willClearWords = w ? Number(w.c) : 0;
    groupsNew = groupsIn.length;
    wordsNew = wordsIn.length;
  } else if (mode === 'replace' && scope === 'group') {
    const byKey = new Map(query('SELECT id, name, stage, subject, category FROM groups')
      .map(g => [groupKey(g), g]));
    const src = groupsIn[0];
    const target = src ? byKey.get(groupKey(src)) : null;
    if (target) {
      groupsMatched = 1;
      willClearGroups = 1;
      const c = queryOne('SELECT COUNT(*) AS c FROM words WHERE group_id = ?', [target.id]);
      willClearWords = c ? Number(c.c) : 0;
    } else {
      groupsNew = 1;
    }
    wordsNew = wordsIn.length;
  } else {
    const byKey = new Map(query('SELECT id, name, stage, subject, category FROM groups')
      .map(g => [groupKey(g), g]));
    const targetOfSrc = new Map();
    for (const g of groupsIn) {
      const hit = byKey.get(groupKey(g));
      if (hit) { groupsMatched++; targetOfSrc.set(Number(g.id), Number(hit.id)); }
      else groupsNew++;
    }
    const wordIndex = new Set();
    for (const gid of new Set(targetOfSrc.values())) {
      query('SELECT LOWER(word) AS w FROM words WHERE group_id = ?', [gid])
        .forEach(r => wordIndex.add(`${gid}|${r.w}`));
    }
    for (const w of wordsIn) {
      const targetId = targetOfSrc.get(Number(w.group_id));
      const key = `${targetId}|${String(w.word || '').toLowerCase()}`;
      if (targetId && wordIndex.has(key)) wordsUpdated++;
      else wordsNew++;
    }
  }

  return {
    ok: true, scope, mode,
    version: Number(data && data.version) || 0,
    exported_by: (data && data.exported_by) || '',
    groups_new: groupsNew, groups_matched: groupsMatched,
    words_new: wordsNew, words_updated: wordsUpdated,
    will_clear_groups: willClearGroups, will_clear_words: willClearWords
  };
}

app.post('/api/import/preview', auth, requireAdmin, (req, res) => {
  const { data, mode } = parsePayload(req.body);
  if (!data || !Array.isArray(data.groups)) {
    return res.status(400).json({ error: '无效的 JSON 文件' });
  }
  if (data.groups.length > MAX_GROUPS) return res.status(400).json({ error: `分组数量超过上限 ${MAX_GROUPS}` });
  if (Array.isArray(data.words) && data.words.length > MAX_WORDS) {
    return res.status(400).json({ error: `条目数量超过上限 ${MAX_WORDS}，请分批导入` });
  }
  try {
    res.json(analyzeImport(data, mode));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: '预检失败: ' + e.message });
  }
});

// 单分组替换：只清空这个分组的词与相关进度
function clearOneGroup(groupId) {
  const db = getDb();
  const ids = query('SELECT id FROM words WHERE group_id = ?', [groupId]).map(r => Number(r.id));
  for (const id of ids) db.run('DELETE FROM learning_records WHERE word_id = ?', [id]);
  db.run('DELETE FROM study_progress WHERE group_id = ?', [groupId]);
  db.run('DELETE FROM mode_config WHERE group_id = ?', [groupId]);
  db.run('DELETE FROM user_mode_progress WHERE group_id = ?', [groupId]);
  db.run('DELETE FROM words WHERE group_id = ?', [groupId]);
}

function runImport(userId, data, mode) {
  const db = getDb();
  const now = () => new Date().toISOString();
  const lastId = () => {
    const r = queryOne('SELECT last_insert_rowid() AS id');
    return r ? Number(r.id) : null;
  };

  const scope = data.scope === 'group' ? 'group' : 'full';
  const groupsIn = data.groups || [];
  const wordsIn = data.words || [];
  if (!groupsIn.length) throw new Error('文件中没有分组');

  // 全库导入：先补齐阶段/学科配置（不覆盖已改名）
  if (scope === 'full') {
    for (const s of data.stages || []) {
      if (!s || !s.key || !s.name) continue;
      db.run(`INSERT INTO stages (key, name, icon, sort) VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET icon = COALESCE(NULLIF(excluded.icon, ''), stages.icon)`,
        [s.key, s.name, s.icon || '🎓', Number(s.sort) || 0]);
    }
    for (const s of data.subjects || []) {
      if (!s || !s.stage_key || !s.key || !s.name) continue;
      db.run(`INSERT INTO subjects (stage_key, key, name, icon, sort) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(stage_key, key) DO UPDATE SET icon = COALESCE(NULLIF(excluded.icon, ''), subjects.icon)`,
        [s.stage_key, s.key, s.name, s.icon || '📘', Number(s.sort) || 0]);
    }
  }

  const stats = {
    ok: true, scope, mode,
    groups_created: 0, groups_matched: 0,
    words_created: 0, words_updated: 0, words_skipped: 0,
    records_imported: 0, records_unmatched: 0, progress_imported: 0
  };
  const groupMap = new Map();
  const wordMap = new Map();

  if (mode === 'replace' && scope === 'full') {
    db.run('DELETE FROM exam_records');
    db.run('DELETE FROM exams');
    db.run('DELETE FROM questions');
    db.run('DELETE FROM learning_records');
    db.run('DELETE FROM user_mode_progress');
    db.run('DELETE FROM mode_config');
    db.run('DELETE FROM study_progress');
    db.run('DELETE FROM words');
    db.run('DELETE FROM groups');

    for (const g of groupsIn) {
      const ns = normalizeStageSubject(g);
      db.run('INSERT INTO groups (id, user_id, name, description, stage, subject, category, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [Number(g.id), userId, g.name, g.description || '', ns.stage, ns.subject,
          g.category || 'vocab', g.created_at || now()]);
      groupMap.set(Number(g.id), Number(g.id));
    }
    stats.groups_created = groupsIn.length;

    for (const w of wordsIn) {
      db.run('INSERT INTO words (id, group_id, word, english_def, chinese_def, us_phone, uk_phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [Number(w.id), Number(w.group_id), w.word, w.english_def || '', w.chinese_def || '',
          w.us_phone || '', w.uk_phone || '', w.created_at || now()]);
      wordMap.set(Number(w.id), Number(w.id));
    }
    stats.words_created = wordsIn.length;
  } else {
    let existing = query('SELECT * FROM groups');
    const byKey = new Map(existing.map(g => [groupKey(g), g]));

    if (mode === 'replace' && scope === 'group') {
      const src = groupsIn[0];
      const target = byKey.get(groupKey(src));
      if (target) {
        clearOneGroup(Number(target.id));
        groupMap.set(Number(src.id), Number(target.id));
        stats.groups_matched = 1;
        existing = existing.filter(g => Number(g.id) !== Number(target.id));
      }
    }

    for (const g of groupsIn) {
      if (groupMap.has(Number(g.id))) continue;
      const hit = mode === 'merge' ? byKey.get(groupKey(g)) : null;
      if (hit) {
        groupMap.set(Number(g.id), Number(hit.id));
        stats.groups_matched++;
      } else {
        const ns = normalizeStageSubject(g);
        db.run('INSERT INTO groups (user_id, name, description, stage, subject, category, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [userId, g.name, g.description || '', ns.stage, ns.subject, g.category || 'vocab', now()]);
        groupMap.set(Number(g.id), lastId());
        stats.groups_created++;
      }
    }

    const wordIndex = new Map();
    for (const gid of new Set(groupMap.values())) {
      query('SELECT id, LOWER(word) AS w FROM words WHERE group_id = ?', [gid])
        .forEach(r => wordIndex.set(`${gid}|${r.w}`, Number(r.id)));
    }

    for (const w of wordsIn) {
      const targetGid = groupMap.get(Number(w.group_id));
      if (!targetGid) { stats.words_skipped++; continue; }
      const key = `${targetGid}|${String(w.word || '').toLowerCase()}`;
      const hitId = wordIndex.get(key);
      const us = w.us_phone || '';
      const uk = w.uk_phone || '';

      if (hitId) {
        db.run(`UPDATE words SET english_def = ?, chinese_def = ?,
          us_phone = CASE WHEN us_phone IS NULL OR us_phone = '' THEN ? ELSE us_phone END,
          uk_phone = CASE WHEN uk_phone IS NULL OR uk_phone = '' THEN ? ELSE uk_phone END
          WHERE id = ?`,
          [w.english_def || '', w.chinese_def || '', us, uk, hitId]);
        wordMap.set(Number(w.id), hitId);
        stats.words_updated++;
      } else {
        db.run('INSERT INTO words (group_id, word, english_def, chinese_def, us_phone, uk_phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [targetGid, w.word, w.english_def || '', w.chinese_def || '', us, uk, now()]);
        const id = lastId();
        wordIndex.set(key, id);
        wordMap.set(Number(w.id), id);
        stats.words_created++;
      }
    }
  }

  // 学习记录：按 wordMap 还原到当前账号
  for (const r of data.learning_records || []) {
    const wordId = wordMap.get(Number(r.word_id));
    if (!wordId) { stats.records_unmatched++; continue; }
    const old = queryOne('SELECT id FROM learning_records WHERE user_id = ? AND word_id = ?', [userId, wordId]);
    const params = [
      Number(r.level) || 0, Number(r.correct_count) || 0, Number(r.wrong_count) || 0,
      r.last_reviewed || null, r.next_review || null, Number(r.mastered) || 0,
      Number(r.mistake_streak) || 0
    ];
    if (old) {
      db.run(`UPDATE learning_records SET level = ?, correct_count = ?, wrong_count = ?,
        last_reviewed = ?, next_review = ?, mastered = ?, mistake_streak = ? WHERE id = ?`,
        [...params, old.id]);
    } else {
      db.run(`INSERT INTO learning_records
        (user_id, word_id, level, correct_count, wrong_count, last_reviewed, next_review, mastered, mistake_streak)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, wordId, ...params]);
    }
    stats.records_imported++;
  }

  // 续学进度
  for (const p of data.study_progress || []) {
    const gid = groupMap.get(Number(p.group_id));
    if (!gid) continue;
    const lastWordId = p.last_word_id == null ? null : (wordMap.get(Number(p.last_word_id)) || null);
    const old = queryOne('SELECT id, last_word_id FROM study_progress WHERE user_id = ? AND group_id = ?', [userId, gid]);
    if (old) {
      db.run('UPDATE study_progress SET order_mode = ?, last_word_id = COALESCE(?, last_word_id), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [p.order_mode === 'order' ? 'order' : 'random', lastWordId, old.id]);
    } else {
      db.run('INSERT INTO study_progress (user_id, group_id, order_mode, last_word_id) VALUES (?, ?, ?, ?)',
        [userId, gid, p.order_mode === 'order' ? 'order' : 'random', lastWordId]);
    }
    stats.progress_imported++;
  }

  // 管理员起始页配置
  for (const m of data.mode_config || []) {
    const gid = groupMap.get(Number(m.group_id));
    if (!gid || !m.mode) continue;
    const page = Math.max(1, Number(m.start_page) || 1);
    const old = queryOne('SELECT id FROM mode_config WHERE group_id = ? AND mode = ?', [gid, m.mode]);
    if (old) db.run('UPDATE mode_config SET start_page = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [page, old.id]);
    else db.run('INSERT INTO mode_config (group_id, mode, start_page) VALUES (?, ?, ?)', [gid, m.mode, page]);
  }

  // 学生已确认的起始页
  for (const m of data.user_mode_progress || []) {
    const gid = groupMap.get(Number(m.group_id));
    if (!gid || !m.mode) continue;
    const page = Math.max(1, Number(m.start_page) || 1);
    const old = queryOne('SELECT id FROM user_mode_progress WHERE user_id = ? AND group_id = ? AND mode = ?',
      [userId, gid, m.mode]);
    if (old) db.run('UPDATE user_mode_progress SET start_page = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [page, old.id]);
    else db.run('INSERT INTO user_mode_progress (user_id, group_id, mode, start_page) VALUES (?, ?, ?, ?)',
      [userId, gid, m.mode, page]);
  }

  // ===== 题库题目（阶段 3）：按 group 映射 + 题干去重 =====
  const qMap = new Map();
  if (Array.isArray(data.questions) && data.questions.length) {
    const qIndex = new Map();
    for (const gid of new Set(groupMap.values())) {
      query('SELECT id, stem FROM questions WHERE group_id = ?', [gid])
        .forEach(r => qIndex.set(`${gid}|${String(r.stem || '').trim()}`, Number(r.id)));
    }
    for (const q of data.questions) {
      const targetGid = groupMap.get(Number(q.group_id));
      if (!targetGid) continue;
      const stemKey = `${targetGid}|${String(q.stem || '').trim()}`;
      const hitId = qIndex.get(stemKey);
      if (hitId) {
        db.run('UPDATE questions SET option_a = ?, option_b = ?, option_c = ?, option_d = ?, answer = ?, explain = ? WHERE id = ?',
          [q.option_a || '', q.option_b || '', q.option_c || null, q.option_d || null,
            String(q.answer || '').trim().toUpperCase(), q.explain || '', hitId]);
        qMap.set(Number(q.id), hitId);
      } else {
        const newId = runInsert('INSERT INTO questions (group_id, stem, option_a, option_b, option_c, option_d, answer, explain, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [targetGid, q.stem, q.option_a || '', q.option_b || '', q.option_c || null, q.option_d || null,
            String(q.answer || '').trim().toUpperCase(), q.explain || '', q.created_at || new Date().toISOString()]);
        qIndex.set(stemKey, Number(newId));
        qMap.set(Number(q.id), Number(newId));
      }
    }
  }

  // ===== 考核试卷（阶段 4）=====
  const eMap = new Map();
  if (Array.isArray(data.exams) && data.exams.length) {
    const eIndex = new Map();
    for (const gid of new Set(groupMap.values())) {
      query('SELECT id, name FROM exams WHERE group_id = ?', [gid])
        .forEach(r => eIndex.set(`${gid}|${String(r.name || '').trim()}`, Number(r.id)));
    }
    for (const e of data.exams) {
      const targetGid = groupMap.get(Number(e.group_id));
      if (!targetGid) continue;
      const key = `${targetGid}|${String(e.name || '').trim()}`;
      const hitId = eIndex.get(key);
      if (hitId) {
        db.run('UPDATE exams SET question_count = ?, time_limit_minutes = ? WHERE id = ?',
          [Math.max(1, Number(e.question_count) || 10), Math.max(1, Number(e.time_limit_minutes) || 15), hitId]);
        eMap.set(Number(e.id), hitId);
      } else {
        const newId = runInsert('INSERT INTO exams (group_id, name, question_count, time_limit_minutes, created_at) VALUES (?, ?, ?, ?, ?)',
          [targetGid, e.name, Math.max(1, Number(e.question_count) || 10),
            Math.max(1, Number(e.time_limit_minutes) || 15), e.created_at || new Date().toISOString()]);
        eIndex.set(key, Number(newId));
        eMap.set(Number(e.id), Number(newId));
      }
    }
  }

  // ===== 答卷（只恢复当前账号）=====
  if (Array.isArray(data.exam_records) && data.exam_records.length) {
    for (const r of data.exam_records) {
      const eid = eMap.get(Number(r.exam_id));
      if (!eid) continue;
      db.run('INSERT INTO exam_records (exam_id, user_id, score, total, answers, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [eid, userId, Number(r.score) || 0, Number(r.total) || 0,
          r.answers || '{}', r.started_at || null, r.finished_at || null]);
    }
  }

  saveDatabase();
  return stats;
}

app.post('/api/import', auth, requireAdmin, (req, res) => {
  const { data, mode } = parsePayload(req.body);
  if (!data || !Array.isArray(data.groups)) {
    return res.status(400).json({ error: '无效的 JSON 文件' });
  }
  if (data.groups.length > MAX_GROUPS) return res.status(400).json({ error: `分组数量超过上限 ${MAX_GROUPS}` });
  if (Array.isArray(data.words) && data.words.length > MAX_WORDS) {
    return res.status(400).json({ error: `条目数量超过上限 ${MAX_WORDS}，请分批导入` });
  }

  try {
    const stats = runImport(req.userId, data, mode);
    schedulePhoneticFill(null);
    res.json(stats);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: '导入失败: ' + e.message });
  }
});

// 只恢复学习进度：用「阶段+学科+分类+分组名+小写单词」定位，不依赖 id
function progressKey(stage, subject, category, group, word) {
  const s = String(subject || 'igcse').trim() || 'igcse';
  const st = String(stage || 'igcse').trim() || 'igcse';
  return `${st}|${s}|${category || 'vocab'}|${String(group || '').trim().toLowerCase()}|${String(word || '').trim().toLowerCase()}`;
}

app.post('/api/import/progress', auth, (req, res) => {
  const data = req.body && req.body.data ? req.body.data : req.body;
  if (!data || data.scope !== 'progress') {
    return res.status(400).json({ error: '请选择进度备份文件' });
  }

  const db = getDb();
  const stats = { ok: true, matched: 0, unmatched: 0, progress_imported: 0 };

  try {
    const index = new Map();
    query(`
      SELECT w.id AS word_id, LOWER(w.word) AS word,
             g.name AS group_name, g.stage, g.subject, g.category, g.id AS group_id
      FROM words w JOIN groups g ON g.id = w.group_id
    `).forEach(w => {
      index.set(progressKey(w.stage, w.subject, w.category, w.group_name, w.word),
        { wordId: Number(w.word_id), groupId: Number(w.group_id) });
    });

    for (const r of data.records || []) {
      const hit = index.get(progressKey(r.stage, r.subject, r.category, r.group, r.word));
      if (!hit) { stats.unmatched++; continue; }
      const old = queryOne('SELECT id FROM learning_records WHERE user_id = ? AND word_id = ?', [req.userId, hit.wordId]);
      const params = [
        Number(r.level) || 0, Number(r.correct_count) || 0, Number(r.wrong_count) || 0,
        r.last_reviewed || null, r.next_review || null, Number(r.mastered) || 0,
        Number(r.mistake_streak) || 0
      ];
      if (old) {
        db.run(`UPDATE learning_records SET level = ?, correct_count = ?, wrong_count = ?,
          last_reviewed = ?, next_review = ?, mastered = ?, mistake_streak = ? WHERE id = ?`,
          [...params, old.id]);
      } else {
        db.run(`INSERT INTO learning_records
          (user_id, word_id, level, correct_count, wrong_count, last_reviewed, next_review, mastered, mistake_streak)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [req.userId, hit.wordId, ...params]);
      }
      stats.matched++;
    }

    for (const p of data.study_progress || []) {
      const hit = index.get(progressKey(p.stage, p.subject, p.category, p.group, p.last_word));
      const groupRow = hit
        ? { id: hit.groupId }
        : queryOne('SELECT id FROM groups WHERE stage = ? AND subject = ? AND category = ? AND LOWER(name) = ?',
          [String(p.stage || 'igcse'), String(p.subject || 'igcse'), p.category || 'vocab', String(p.group || '').toLowerCase()]);
      if (!groupRow) continue;
      const old = queryOne('SELECT id FROM study_progress WHERE user_id = ? AND group_id = ?',
        [req.userId, groupRow.id]);
      if (old) {
        db.run('UPDATE study_progress SET order_mode = ?, last_word_id = COALESCE(?, last_word_id), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [p.order_mode === 'order' ? 'order' : 'random', hit ? hit.wordId : null, old.id]);
      } else {
        db.run('INSERT INTO study_progress (user_id, group_id, order_mode, last_word_id) VALUES (?, ?, ?, ?)',
          [req.userId, groupRow.id, p.order_mode === 'order' ? 'order' : 'random', hit ? hit.wordId : null]);
      }
      stats.progress_imported++;
    }

    for (const m of data.user_mode_progress || []) {
      const groupRow = queryOne('SELECT id FROM groups WHERE stage = ? AND subject = ? AND category = ? AND LOWER(name) = ?',
        [String(m.stage || 'igcse'), String(m.subject || 'igcse'), m.category || 'vocab', String(m.group || '').toLowerCase()]);
      if (!groupRow || !m.mode) continue;
      const page = Math.max(1, Number(m.start_page) || 1);
      const old = queryOne('SELECT id FROM user_mode_progress WHERE user_id = ? AND group_id = ? AND mode = ?',
        [req.userId, groupRow.id, m.mode]);
      if (old) db.run('UPDATE user_mode_progress SET start_page = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [page, old.id]);
      else db.run('INSERT INTO user_mode_progress (user_id, group_id, mode, start_page) VALUES (?, ?, ?, ?)',
        [req.userId, groupRow.id, m.mode, page]);
    }

    saveDatabase();
    res.json(stats);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: '恢复进度失败: ' + e.message });
  }
});

// ============== 音标接口 ==============

// 查询单个单词的音标（美式/英式）
app.get('/api/phonetic', auth, async (req, res) => {
  const word = String(req.query.word || '').trim()
  if (!word) return res.status(400).json({ error: '缺少 word 参数' })
  const p = await fetchPhonetic(word)
  // 顺手写入数据库，后续加载无需再查
  if (p.us || p.uk) {
    try {
      getDb().run('UPDATE words SET us_phone = ?, uk_phone = ? WHERE LOWER(word) = ?',
        [p.us || '', p.uk || '', word.toLowerCase()])
      saveDatabase()
    } catch (e) { /* 忽略写库失败 */ }
  }
  res.json(p)
})

// 管理员手动触发：为所有缺音标的词补全
app.post('/api/phonetics/fill', auth, requireAdmin, (req, res) => {
  const rows = query("SELECT id, word FROM words WHERE us_phone IS NULL OR us_phone = ''")
  schedulePhoneticFill(null)
  res.json({ ok: true, pending: rows.length })
})

// ============== 发音音频代理（绕开浏览器跨域 / 外网访问限制） ==============

const audioCache = new Map()  // key: "accent:word" -> { buf, source }
const AUDIO_CACHE_MAX = 800

// 有道只对「单词」有录音，词组/带括号/带句点的条目常常缺音频，
// 因此生成多个候选文本逐个尝试（如 emf (electromotive force) → emf）
function audioCandidates(text) {
  const list = []
  const push = (s) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim()
    if (t && !list.includes(t)) list.push(t)
  }
  push(text)
  push(text.replace(/[（(][^）)]*[）)]/g, ' '))   // 去括号内容
  push(text.replace(/\./g, ' '))                  // 去句点 a.c. → a c
  push(text.replace(/[（(][^）)]*[）)]/g, ' ').replace(/\./g, ' '))
  return list
}

async function fetchAudioBuffer(url, timeoutMs = 8000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://fanyi.baidu.com/'
      }
    })
    if (!resp.ok) return null
    const buf = Buffer.from(await resp.arrayBuffer())
    // 太小的响应通常是错误页 / 空音频
    if (!buf || buf.length < 500) return null
    return buf
  } catch (e) {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function sendAudio(res, buf, source) {
  res.set('Content-Type', 'audio/mpeg')
  res.set('Cache-Control', 'public, max-age=2592000')
  res.set('X-Audio-Source', source)
  res.send(buf)
}

app.get('/api/audio', async (req, res) => {
  const word = String(req.query.word || '').trim()
  const accent = req.query.accent === 'uk' ? 'uk' : 'us'

  if (!word) return res.status(400).json({ error: '缺少 word 参数' })
  if (word.length > 80) return res.status(400).json({ error: 'word 过长' })

  const type = accent === 'uk' ? 2 : 1
  const key = `${accent}:${word.toLowerCase()}`

  const cached = audioCache.get(key)
  if (cached) return sendAudio(res, cached.buf, cached.source + ':cache')

  const candidates = audioCandidates(word)
  let buf = null
  let source = null

  // 1) 有道真人录音（逐个候选尝试）
  for (const c of candidates) {
    buf = await fetchAudioBuffer(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(c)}&type=${type}`)
    if (buf) { source = 'youdao'; break }
  }

  // 2) 百度 TTS 兜底：朗读去掉括号后的整段文本
  if (!buf) {
    const spoken = word.replace(/[（()）]/g, ' ').replace(/\s+/g, ' ').trim()
    buf = await fetchAudioBuffer(
      `https://fanyi.baidu.com/gettts?lan=en&text=${encodeURIComponent(spoken)}&spd=3&source=web`)
    if (buf) source = 'baidu'
  }

  // 3) 全部失败：返回 404，前端会回落到浏览器 TTS
  if (!buf) return res.status(404).json({ error: '该词暂无可用音频' })

  if (audioCache.size >= AUDIO_CACHE_MAX) {
    audioCache.delete(audioCache.keys().next().value)
  }
  audioCache.set(key, { buf, source })
  sendAudio(res, buf, source)
})

// ============== 健康检查 ==============

app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// ============== 托管前端静态文件 ==============

const publicDir = path.join(__dirname, 'public');
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API not found' });
    res.sendFile(path.join(publicDir, 'index.html'));
  });
}

// ============== 启动 ==============

async function main() {
  try {
    await initDatabase();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`\n🌐 词汇学习应用启动成功！`);
      console.log(`   监听地址: http://0.0.0.0:${PORT}`);

      // 音标自动巡检：启动后补一次，之后每 10 分钟补一次缺音标的词
      setTimeout(() => schedulePhoneticFill(null), 5000);
      setInterval(() => schedulePhoneticFill(null), 10 * 60 * 1000);
    });
  } catch (e) {
    console.error('数据库初始化失败:', e);
    process.exit(1);
  }
}

main();
