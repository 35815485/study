// SQLite 数据库初始化 - 使用 sql.js（纯 JS + WASM，零原生依赖）
const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

// 数据库文件存到可写目录（部署环境必须用 /tmp，本地用 data 目录）
const DATA_DIR = process.env.TMPDIR || process.env.TEMP ||
  (process.platform === 'win32' ? path.join(__dirname, 'data') : '/tmp');
fs.mkdirSync(DATA_DIR, { recursive: true });
const dbPath = path.join(DATA_DIR, 'vocab.db');

let _db = null;
let _SQL = null;

async function initDatabase() {
  _SQL = await initSqlJs();

  // 尝试从文件加载已有数据库
  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    _db = new _SQL.Database(fileBuffer);
  } else {
    _db = new _SQL.Database();
  }

  // 创建所有表（sql.js 不支持 IF NOT EXISTS 的某些语法，先检查表是否存在）
  _db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  _db.run(`
    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      subject TEXT DEFAULT 'igcse',
      category TEXT DEFAULT 'vocab',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  _db.run(`
    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      word TEXT NOT NULL,
      english_def TEXT NOT NULL,
      chinese_def TEXT NOT NULL,
      kind TEXT DEFAULT 'vocab',
      code TEXT DEFAULT '',
      theme TEXT DEFAULT '',
      tier TEXT DEFAULT '',
      is_syllabus INTEGER DEFAULT 0,
      us_phone TEXT DEFAULT '',
      uk_phone TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (group_id) REFERENCES groups(id)
    )
  `);

  _db.run(`
    CREATE TABLE IF NOT EXISTS learning_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      word_id INTEGER NOT NULL,
      level INTEGER DEFAULT 0,
      correct_count INTEGER DEFAULT 0,
      wrong_count INTEGER DEFAULT 0,
      last_reviewed TEXT,
      next_review TEXT,
      mastered INTEGER DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (word_id) REFERENCES words(id),
      UNIQUE(user_id, word_id)
    )
  `);

  // ===== 平滑迁移：补充新字段（已存在则跳过） =====
  const hasColumn = (table, column) => {
    const res = _db.exec(`PRAGMA table_info(${table})`);
    if (!res || res.length === 0) return false;
    const nameIdx = res[0].columns.indexOf('name');
    return res[0].values.some(row => row[nameIdx] === column);
  };

  // 各模式的起始页（管理员设置，全组共享）
  _db.run(`
    CREATE TABLE IF NOT EXISTS mode_config (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      mode TEXT NOT NULL,
      start_page INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(group_id, mode)
    )
  `);

  // 用户已确认采用的起始页
  _db.run(`
    CREATE TABLE IF NOT EXISTS user_mode_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      mode TEXT NOT NULL,
      start_page INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, group_id, mode)
    )
  `);

  // 出词顺序与续学位置
  _db.run(`
    CREATE TABLE IF NOT EXISTS study_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      order_mode TEXT DEFAULT 'random',
      last_word_id INTEGER,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, group_id)
    )
  `);

  // ===== 题库 / 考核（阶段 3 / 4）=====
  _db.run(`
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      stem TEXT NOT NULL,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      option_c TEXT,
      option_d TEXT,
      answer TEXT NOT NULL,
      explain TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (group_id) REFERENCES groups(id)
    )
  `);
  _db.run(`
    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      question_count INTEGER DEFAULT 10,
      time_limit_minutes INTEGER DEFAULT 15,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (group_id) REFERENCES groups(id)
    )
  `);
  _db.run(`
    CREATE TABLE IF NOT EXISTS exam_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      score INTEGER DEFAULT 0,
      total INTEGER DEFAULT 0,
      answers TEXT DEFAULT '',
      started_at TEXT,
      finished_at TEXT,
      FOREIGN KEY (exam_id) REFERENCES exams(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  if (!hasColumn('groups', 'subject')) {
    _db.run("ALTER TABLE groups ADD COLUMN subject TEXT DEFAULT 'igcse'");
  }
  if (!hasColumn('groups', 'category')) {
    _db.run("ALTER TABLE groups ADD COLUMN category TEXT DEFAULT 'vocab'");
  }
  if (!hasColumn('groups', 'stage')) {
    _db.run("ALTER TABLE groups ADD COLUMN stage TEXT DEFAULT 'igcse'");
  }

  // 原「英文(english)」学科并入「IGCSE 英语(igcse)」
  _db.run("UPDATE groups SET subject = 'igcse' WHERE subject = 'english'");

  // ===== 阶段 / 学科配置表（后台可增删改） =====
  _db.run(`
    CREATE TABLE IF NOT EXISTS stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      icon TEXT DEFAULT '🎓',
      sort INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
  _db.run(`
    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_key TEXT NOT NULL,
      key TEXT NOT NULL,
      name TEXT NOT NULL,
      icon TEXT DEFAULT '📘',
      sort INTEGER DEFAULT 0,
      syllabus_code TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(stage_key, key)
    )
  `);

  // seed 一次（用 stages 表是否为空判断）
  const stageCount = _db.exec('SELECT COUNT(*) AS c FROM stages');
  const n = stageCount.length ? Number(stageCount[0].values[0][0]) : 0;
  if (n === 0) {
    _db.run(`INSERT OR IGNORE INTO stages (key, name, icon, sort) VALUES
      ('igcse','IGCSE','📗',1), ('as','A-Level AS','📗',2), ('a2','A-Level A2','📘',3)`);
  } else {
    // 老库已有 stages 数据（igcse=🎓）不会被上面 INSERT 覆盖，单独 UPDATE 统一为 📗
    _db.run("UPDATE stages SET icon = '📗' WHERE key = 'igcse'");
  }
  // subjects 无论新旧库都要 seed（全新库 stages 为空时也必须初始化学科）
  _db.run(`INSERT OR IGNORE INTO subjects (stage_key, key, name, icon, sort) VALUES
    ('igcse','english','英语','📖',1), ('igcse','math','数学','📐',2),
    ('igcse','physics','物理','⚛️',3), ('igcse','chemistry','化学','🧪',4),
    ('igcse','biology','生物','🧬',5), ('igcse','geography','地理','🌏',6),
    ('igcse','social','社会','🏛️',7),
    ('as','math','数学','📐',1), ('as','physics','物理','⚛️',2),
    ('as','chemistry','化学','🧪',3), ('as','biology','生物','🧬',4),
    ('a2','further-math','进阶数学','🧮',1), ('a2','further-physics','进阶物理','🔬',2),
    ('a2','further-chemistry','进阶化学','⚗️',3)`);

  // 学科代码：math 默认 0580（IGCSE）、9709（AS）——仅当未设置时
  _db.run(`UPDATE subjects SET syllabus_code = CASE
    WHEN stage_key = 'igcse' AND key = 'math' AND (syllabus_code IS NULL OR syllabus_code = '') THEN '0580'
    WHEN stage_key = 'as' AND key = 'math' AND (syllabus_code IS NULL OR syllabus_code = '') THEN '9709'
    ELSE syllabus_code END`);

  if (!hasColumn('users', 'role')) {
    _db.run("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user'");
  }
  if (!hasColumn('words', 'us_phone')) {
    _db.run("ALTER TABLE words ADD COLUMN us_phone TEXT DEFAULT ''");
  }
  if (!hasColumn('words', 'uk_phone')) {
    _db.run("ALTER TABLE words ADD COLUMN uk_phone TEXT DEFAULT ''");
  }
  if (!hasColumn('words', 'kind')) {
    _db.run("ALTER TABLE words ADD COLUMN kind TEXT DEFAULT 'vocab'");
  }
  if (!hasColumn('words', 'code')) {
    _db.run("ALTER TABLE words ADD COLUMN code TEXT DEFAULT ''");
  }
  if (!hasColumn('words', 'theme')) {
    _db.run("ALTER TABLE words ADD COLUMN theme TEXT DEFAULT ''");
  }
  if (!hasColumn('words', 'tier')) {
    _db.run("ALTER TABLE words ADD COLUMN tier TEXT DEFAULT ''");
  }
  if (!hasColumn('words', 'is_syllabus')) {
    _db.run("ALTER TABLE words ADD COLUMN is_syllabus INTEGER DEFAULT 0");
  }
  if (!hasColumn('subjects', 'syllabus_code')) {
    _db.run("ALTER TABLE subjects ADD COLUMN syllabus_code TEXT DEFAULT ''");
  }
  if (!hasColumn('learning_records', 'mistake_streak')) {
    _db.run("ALTER TABLE learning_records ADD COLUMN mistake_streak INTEGER DEFAULT 0");
  }

  saveDatabase();
  return _db;
}

function saveDatabase() {
  if (!_db) return;
  const data = _db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
}

function getDb() {
  return _db;
}

function getSql() {
  return _SQL;
}

module.exports = { initDatabase, saveDatabase, getDb, getSql };
