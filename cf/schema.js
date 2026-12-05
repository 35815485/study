// 首次访问时兜底建表（避免忘记执行 schema.sql 时直接 500）
// 每个 isolate 只执行一次，后续请求走内存标记，无额外开销

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT DEFAULT 'user',
    created_at    TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS groups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    name        TEXT NOT NULL,
    description TEXT,
    subject     TEXT DEFAULT 'igcse',
    category    TEXT DEFAULT 'vocab',
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  // 词条表：词汇(kind='vocab')与知识点(kind='knowledge')统一存储
  // word=术语/知识点名，english_def=英文原文，chinese_def=中文翻译
  // code/theme/tier=大纲编号/主题/分层(仅知识点)，is_syllabus=大纲来源标记
  `CREATE TABLE IF NOT EXISTS words (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id    INTEGER NOT NULL,
    word        TEXT NOT NULL,
    english_def TEXT NOT NULL,
    chinese_def TEXT NOT NULL,
    us_phone    TEXT DEFAULT '',
    uk_phone    TEXT DEFAULT '',
    kind        TEXT DEFAULT 'vocab',
    code        TEXT DEFAULT '',
    theme       TEXT DEFAULT '',
    tier        TEXT DEFAULT '',
    is_syllabus INTEGER DEFAULT 0,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS learning_records (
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
  )`,
  `CREATE TABLE IF NOT EXISTS study_progress (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL,
    group_id     INTEGER NOT NULL,
    order_mode   TEXT DEFAULT 'random',
    last_word_id INTEGER,
    updated_at   TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, group_id)
  )`,
  `CREATE TABLE IF NOT EXISTS mode_config (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id   INTEGER NOT NULL,
    mode       TEXT NOT NULL,
    start_page INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(group_id, mode),
    FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS user_mode_progress (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    group_id   INTEGER NOT NULL,
    mode       TEXT NOT NULL,
    start_page INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, group_id, mode)
  )`,
  'CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)',
  `CREATE TABLE IF NOT EXISTS stages (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    key    TEXT UNIQUE NOT NULL,
    name   TEXT NOT NULL,
    icon   TEXT DEFAULT '🎓',
    sort   INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS subjects (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    stage_key TEXT NOT NULL,
    key       TEXT NOT NULL,
    name      TEXT NOT NULL,
    icon      TEXT DEFAULT '📘',
    sort      INTEGER DEFAULT 0,
    syllabus_code TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(stage_key, key)
  )`,
  // 题库：单选题目（挂题库分组 category='question' 下）
  `CREATE TABLE IF NOT EXISTS questions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id   INTEGER NOT NULL,
    stem       TEXT NOT NULL,
    option_a   TEXT NOT NULL,
    option_b   TEXT NOT NULL,
    option_c   TEXT,
    option_d   TEXT,
    answer     TEXT NOT NULL,
    explain    TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
  )`,
  // 考核：试卷（从题库抽题 + 限时，挂考核分组 category='exam' 下）
  `CREATE TABLE IF NOT EXISTS exams (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id    INTEGER NOT NULL,
    name        TEXT NOT NULL,
    question_count INTEGER DEFAULT 10,
    time_limit_minutes INTEGER DEFAULT 15,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
  )`,
  // 答卷：孩子作答结果（独立统计）
  `CREATE TABLE IF NOT EXISTS exam_records (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id     INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    score       INTEGER DEFAULT 0,
    total       INTEGER DEFAULT 0,
    answers     TEXT DEFAULT '',
    started_at  TEXT,
    finished_at TEXT,
    FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  'CREATE INDEX IF NOT EXISTS idx_words_group      ON words(group_id)',
  'CREATE INDEX IF NOT EXISTS idx_words_word_lower ON words(LOWER(word))',
  'CREATE INDEX IF NOT EXISTS idx_lr_user_word     ON learning_records(user_id, word_id)',
  'CREATE INDEX IF NOT EXISTS idx_lr_next_review   ON learning_records(user_id, next_review)'
];

let ready = false;
let pending = null;

// 老库平滑迁移：补齐 groups 新增的学科/分类/阶段列
async function ensureGroupColumns(db) {
  const res = await db.prepare('PRAGMA table_info(groups)').all();
  const cols = (res.results || []).map(r => r.name);
  const stmts = [];
  if (!cols.includes('subject')) {
    stmts.push(db.prepare("ALTER TABLE groups ADD COLUMN subject TEXT DEFAULT 'igcse'"));
  }
  if (!cols.includes('category')) {
    stmts.push(db.prepare("ALTER TABLE groups ADD COLUMN category TEXT DEFAULT 'vocab'"));
  }
  if (!cols.includes('stage')) {
    stmts.push(db.prepare("ALTER TABLE groups ADD COLUMN stage TEXT DEFAULT 'igcse'"));
  }
  if (stmts.length) await db.batch(stmts);
}

// 老库平滑迁移：words 新增 kind/code/theme/tier/is_syllabus 列
async function ensureWordColumns(db) {
  const res = await db.prepare('PRAGMA table_info(words)').all();
  const cols = (res.results || []).map(r => r.name);
  const stmts = [];
  if (!cols.includes('kind')) stmts.push(db.prepare("ALTER TABLE words ADD COLUMN kind TEXT DEFAULT 'vocab'"));
  if (!cols.includes('code')) stmts.push(db.prepare("ALTER TABLE words ADD COLUMN code TEXT DEFAULT ''"));
  if (!cols.includes('theme')) stmts.push(db.prepare("ALTER TABLE words ADD COLUMN theme TEXT DEFAULT ''"));
  if (!cols.includes('tier')) stmts.push(db.prepare("ALTER TABLE words ADD COLUMN tier TEXT DEFAULT ''"));
  if (!cols.includes('is_syllabus')) stmts.push(db.prepare("ALTER TABLE words ADD COLUMN is_syllabus INTEGER DEFAULT 0"));
  if (stmts.length) await db.batch(stmts);
}

// 老库平滑迁移：subjects 新增 syllabus_code 列
async function ensureSubjectColumns(db) {
  const res = await db.prepare('PRAGMA table_info(subjects)').all();
  const cols = (res.results || []).map(r => r.name);
  if (!cols.includes('syllabus_code')) {
    await db.prepare("ALTER TABLE subjects ADD COLUMN syllabus_code TEXT DEFAULT ''").run();
  }
}

// 一次性迁移：原「英文(english)」学科并入「IGCSE 英语(igcse)」
// 用 app_meta 记录标记，避免每次冷启动重复执行
async function migrateEnglishToIgcse(db) {
  const done = await db.prepare(
    "SELECT value FROM app_meta WHERE key = 'subject_english_to_igcse'").first();
  if (done) return;

  await db.prepare("UPDATE groups SET subject = 'igcse' WHERE subject = 'english'").run();
  await db.prepare(
    "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('subject_english_to_igcse', '1')").run();
}

// 一次性迁移：IGCSE 阶段图标统一为 📗（与 A-Level AS 一致）
// 线上已有 stages 数据（igcse=🎓）不会被 seed 覆盖，需单独 UPDATE
async function migrateIgcseIcon(db) {
  const done = await db.prepare(
    "SELECT value FROM app_meta WHERE key = 'igcse_icon_v2'").first();
  if (done) return;

  await db.prepare("UPDATE stages SET icon = '📗' WHERE key = 'igcse'").run();
  await db.prepare(
    "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('igcse_icon_v2', '1')").run();
}

// ===== 阶段/学科初始数据（只 seed 一次）=====
const STAGES_SEED = [
  { key: 'igcse', name: 'IGCSE', icon: '📗', sort: 1 },
  { key: 'as', name: 'A-Level AS', icon: '📗', sort: 2 },
  { key: 'a2', name: 'A-Level A2', icon: '📘', sort: 3 }
];
const SUBJECTS_SEED = {
  igcse: [
    ['english', '英语', '📖', 1, ''], ['math', '数学', '📐', 2, '0580'], ['physics', '物理', '⚛️', 3, ''],
    ['chemistry', '化学', '🧪', 4, ''], ['biology', '生物', '🧬', 5, ''],
    ['geography', '地理', '🌏', 6, ''], ['social', '社会', '🏛️', 7, '']
  ],
  as: [
    ['math', '数学', '📐', 1, '9709'], ['physics', '物理', '⚛️', 2, ''],
    ['chemistry', '化学', '🧪', 3, ''], ['biology', '生物', '🧬', 4, '']
  ],
  a2: [
    ['further-math', '进阶数学', '🧮', 1, ''], ['further-physics', '进阶物理', '🔬', 2, ''],
    ['further-chemistry', '进阶化学', '⚗️', 3, '']
  ]
};

async function seedStagesSubjects(db) {
  const done = await db.prepare(
    "SELECT value FROM app_meta WHERE key = 'stages_subjects_seeded'").first();
  if (done) return;

  const stmts = [];
  for (const s of STAGES_SEED) {
    stmts.push(db.prepare(
      'INSERT OR IGNORE INTO stages (key, name, icon, sort) VALUES (?, ?, ?, ?)'
    ).bind(s.key, s.name, s.icon, s.sort));
  }
  for (const [stageKey, list] of Object.entries(SUBJECTS_SEED)) {
    for (const [key, name, icon, sort, code] of list) {
      stmts.push(db.prepare(
        'INSERT OR IGNORE INTO subjects (stage_key, key, name, icon, sort, syllabus_code) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(stageKey, key, name, icon, sort, code || ''));
    }
  }
  if (stmts.length) await db.batch(stmts);
  await db.prepare(
    "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('stages_subjects_seeded', '1')").run();
}

export async function ensureSchema(db) {
  if (ready) return;
  if (pending) return pending;
  pending = db.batch(STATEMENTS.map(sql => db.prepare(sql)))
    .then(() => ensureGroupColumns(db))
    .then(() => ensureWordColumns(db))
    .then(() => ensureSubjectColumns(db))
    .then(() => migrateEnglishToIgcse(db))
    .then(() => seedStagesSubjects(db))
    .then(() => migrateIgcseIcon(db))
    .then(() => { ready = true; })
    .finally(() => { pending = null; });
  return pending;
}
