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

// ============== 词汇组管理 ==============

// 词库共享：所有登录用户看到同一份分组
app.get('/api/groups', auth, (req, res) => {
  const groups = query(`
    SELECT g.*, COUNT(w.id) as word_count
    FROM groups g
    LEFT JOIN words w ON w.group_id = g.id
    GROUP BY g.id
    ORDER BY g.created_at DESC
  `);
  res.json(groups);
});

app.post('/api/groups', auth, requireAdmin, (req, res) => {
  const { name, description } = req.body;
  if (!name) return res.status(400).json({ error: '分组名称不能为空' });
  const id = runInsert('INSERT INTO groups (user_id, name, description) VALUES (?, ?, ?)',
    [req.userId, name, description || '']);
  res.json({ id, name, description });
});

app.delete('/api/groups/:id', auth, requireAdmin, (req, res) => {
  const cnt = runCheck('DELETE FROM groups WHERE id = ?', [req.params.id]);
  if (cnt === 0) return res.status(404).json({ error: '分组不存在' });
  res.json({ ok: true });
});

app.put('/api/groups/:id', auth, requireAdmin, (req, res) => {
  const { name, description } = req.body;
  const cnt = runCheck('UPDATE groups SET name = ?, description = ? WHERE id = ?',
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
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  if (!text) return res.status(400).json({ error: '内容不能为空' });

  const lines = text.split(/\r?\n/).filter(l => l.trim());
  let success = 0, failed = 0;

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

      const wordId = runInsert('INSERT INTO words (group_id, word, english_def, chinese_def) VALUES (?, ?, ?, ?)',
        [groupId, word, englishDef, chineseDef]);
      run('INSERT OR IGNORE INTO learning_records (user_id, word_id) VALUES (?, ?)', [req.userId, wordId]);
      success++;
    } catch (e) {
      failed++;
    }
  }

  // 导入完成后后台补全音标
  schedulePhoneticFill(groupId);

  res.json({ success, failed });
});

app.post('/api/groups/:id/words', auth, requireAdmin, (req, res) => {
  const groupId = req.params.id;
  const { word, englishDef, chineseDef } = req.body;
  const group = queryOne('SELECT * FROM groups WHERE id = ?', [groupId]);
  if (!group) return res.status(404).json({ error: '分组不存在' });
  if (!word) return res.status(400).json({ error: '单词不能为空' });

  const id = runInsert('INSERT INTO words (group_id, word, english_def, chinese_def) VALUES (?, ?, ?, ?)',
    [groupId, word, englishDef || '', chineseDef || '']);
  run('INSERT OR IGNORE INTO learning_records (user_id, word_id) VALUES (?, ?)', [req.userId, id]);
  fillPhoneticsAsync([{ id, word }]);
  res.json({ id, word, englishDef, chineseDef });
});

app.put('/api/words/:id', auth, requireAdmin, (req, res) => {
  const { word, englishDef, chineseDef } = req.body;
  const w = queryOne('SELECT * FROM words WHERE id = ?', [req.params.id]);
  if (!w) return res.status(404).json({ error: '词汇不存在' });
  run('UPDATE words SET word=?, english_def=?, chinese_def=?, us_phone=?, uk_phone=? WHERE id=?',
    [word, englishDef, chineseDef, '', '', req.params.id]);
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

// ============== 数据导出 / 导入 ==============

// 导出全库词库 + 当前账号的学习记录（仅管理员）
app.get('/api/export', auth, requireAdmin, (req, res) => {
  try {
    const groups = query('SELECT * FROM groups ORDER BY id')
    const words = query('SELECT * FROM words ORDER BY group_id, id')
    const records = query('SELECT * FROM learning_records WHERE user_id = ?', [req.userId])

    res.json({
      version: 2,
      exported_at: new Date().toISOString(),
      groups,
      words,
      learning_records: records
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: '导出失败' })
  }
})

// 从 JSON 导入（会替换全库词库与所有学习记录，仅管理员）
app.post('/api/import', auth, requireAdmin, (req, res) => {
  const data = req.body
  if (!data || !Array.isArray(data.groups)) {
    return res.status(400).json({ error: '无效的 JSON 文件' })
  }

  try {
    // 全库替换：先清空学习记录、单词、分组
    run('DELETE FROM learning_records')
    run('DELETE FROM words')
    run('DELETE FROM groups')

    // 插入分组
    const groupIdMap = {}  // 旧ID → 新ID
    for (const g of data.groups) {
      const newId = runInsert('INSERT INTO groups (user_id, name, description) VALUES (?, ?, ?)',
        [req.userId, g.name, g.description || ''])
      groupIdMap[g.id] = newId
    }

    // 插入单词（含音标）
    const wordIdMap = {}
    for (const w of data.words || []) {
      const newGroupId = groupIdMap[w.group_id]
      if (!newGroupId) continue
      const newId = runInsert(
        'INSERT INTO words (group_id, word, english_def, chinese_def, us_phone, uk_phone) VALUES (?, ?, ?, ?, ?, ?)',
        [newGroupId, w.word, w.english_def || '', w.chinese_def || '', w.us_phone || '', w.uk_phone || ''])
      wordIdMap[w.id] = newId
    }

    // 插入学习记录（只恢复当前账号的）
    for (const r of data.learning_records || []) {
      const newWordId = wordIdMap[r.word_id]
      if (!newWordId) continue
      run(`INSERT INTO learning_records (user_id, word_id, level, correct_count, wrong_count, last_reviewed, next_review, mastered)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.userId, newWordId, r.level || 0, r.correct_count || 0, r.wrong_count || 0,
         r.last_reviewed || null, r.next_review || null, r.mastered || 0])
    }

    // 导入的词若缺音标，后台补全
    schedulePhoneticFill(null)

    res.json({ ok: true, groups: data.groups.length, words: Object.keys(wordIdMap).length })
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: '导入失败: ' + e.message })
  }
})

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
