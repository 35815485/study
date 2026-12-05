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

  if (!hasColumn('groups', 'subject')) {
    _db.run("ALTER TABLE groups ADD COLUMN subject TEXT DEFAULT 'igcse'");
  }
  if (!hasColumn('groups', 'category')) {
    _db.run("ALTER TABLE groups ADD COLUMN category TEXT DEFAULT 'vocab'");
  }

  // 原「英文(english)」学科并入「IGCSE 英语(igcse)」
  _db.run("UPDATE groups SET subject = 'igcse' WHERE subject = 'english'");

  if (!hasColumn('users', 'role')) {
    _db.run("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user'");
  }
  if (!hasColumn('words', 'us_phone')) {
    _db.run("ALTER TABLE words ADD COLUMN us_phone TEXT DEFAULT ''");
  }
  if (!hasColumn('words', 'uk_phone')) {
    _db.run("ALTER TABLE words ADD COLUMN uk_phone TEXT DEFAULT ''");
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
