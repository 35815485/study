-- 学习平台 · Cloudflare D1 数据库结构
-- 初始化：
--   本地  npx wrangler d1 execute vocab-db --local  --file=./schema.sql
--   线上  npx wrangler d1 execute vocab-db --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT DEFAULT 'user',
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS groups (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  stage       TEXT DEFAULT 'igcse',
  subject     TEXT DEFAULT 'igcse',
  category    TEXT DEFAULT 'vocab',
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS words (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id    INTEGER NOT NULL,
  word        TEXT NOT NULL,
  english_def TEXT NOT NULL,
  chinese_def TEXT NOT NULL,
  us_phone    TEXT DEFAULT '',
  uk_phone    TEXT DEFAULT '',
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS learning_records (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL,
  word_id        INTEGER NOT NULL,
  level          INTEGER DEFAULT 0,
  correct_count  INTEGER DEFAULT 0,
  wrong_count    INTEGER DEFAULT 0,
  last_reviewed  TEXT,
  next_review    TEXT,
  mastered       INTEGER DEFAULT 0,
  mistake_streak INTEGER DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE,
  UNIQUE(user_id, word_id)
);

-- 每种游戏模式的起始页（管理员设置，全组共享）
CREATE TABLE IF NOT EXISTS mode_config (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id   INTEGER NOT NULL,
  mode       TEXT NOT NULL,
  start_page INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(group_id, mode),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
);

-- 每个用户在分组内的出词顺序与续学位置
CREATE TABLE IF NOT EXISTS study_progress (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL,
  group_id     INTEGER NOT NULL,
  order_mode   TEXT DEFAULT 'random',
  last_word_id INTEGER,
  updated_at   TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, group_id)
);

-- 一次性迁移标记（如「英文并入 IGCSE 英语」）
CREATE TABLE IF NOT EXISTS app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- 学习阶段（后台可配置：IGCSE / A-Level AS / A-Level A2）
CREATE TABLE IF NOT EXISTS stages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT UNIQUE NOT NULL,
  name       TEXT NOT NULL,
  icon       TEXT DEFAULT '🎓',
  sort       INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 学科（挂在阶段下，后台可配置）
CREATE TABLE IF NOT EXISTS subjects (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  stage_key  TEXT NOT NULL,
  key        TEXT NOT NULL,
  name       TEXT NOT NULL,
  icon       TEXT DEFAULT '📘',
  sort       INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(stage_key, key)
);

-- 用户已确认采用的起始页（点「从该页开始」后写入）
CREATE TABLE IF NOT EXISTS user_mode_progress (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  group_id   INTEGER NOT NULL,
  mode       TEXT NOT NULL,
  start_page INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, group_id, mode)
);

CREATE INDEX IF NOT EXISTS idx_words_group      ON words(group_id);
CREATE INDEX IF NOT EXISTS idx_words_word_lower ON words(LOWER(word));
CREATE INDEX IF NOT EXISTS idx_lr_user_word     ON learning_records(user_id, word_id);
CREATE INDEX IF NOT EXISTS idx_lr_next_review   ON learning_records(user_id, next_review);

-- 老库迁移（正常由 cf/schema.js 自动执行，手工建库时可手动跑一次）
-- UPDATE groups SET subject = 'igcse' WHERE subject = 'english';
-- ALTER TABLE groups ADD COLUMN stage TEXT DEFAULT 'igcse';
-- 阶段/学科初始数据（stages/subjects 表为空时执行）
-- INSERT INTO stages (key,name,icon,sort) VALUES
--   ('igcse','IGCSE','🎓',1),('as','A-Level AS','📗',2),('a2','A-Level A2','📘',3);
-- INSERT INTO subjects (stage_key,key,name,icon,sort) VALUES
--   ('igcse','english','英语','📖',1),('igcse','math','数学','📐',2),
--   ('igcse','physics','物理','⚛️',3),('igcse','chemistry','化学','🧪',4),
--   ('igcse','biology','生物','🧬',5),('igcse','geography','地理','🌏',6),
--   ('igcse','social','社会','🏛️',7),
--   ('as','math','数学','📐',1),('as','physics','物理','⚛️',2),
--   ('as','chemistry','化学','🧪',3),('as','biology','生物','🧬',4),
--   ('a2','further-math','进阶数学','🧮',1),('a2','further-physics','进阶物理','🔬',2),
--   ('a2','further-chemistry','进阶化学','⚗️',3);
