# 🎓 学习平台（vocab-app）

面向孩子的私有自学自测平台：按学科组织内容，词汇用闪卡/拼写，知识点用闪卡/选择闯关，
结合艾宾浩斯遗忘曲线自动安排复习，支持音标、真人发音、手机浏览器。

- 线上地址：https://study-crv.pages.dev
- 代码仓库：https://github.com/35815485/study

---

## 功能特性

| 功能 | 说明 |
|------|------|
| 共享词库 | 管理员维护一份词库，所有账号可见；学习进度按账号独立 |
| 管理员权限 | 只有管理员能增删改分组与单词、导入/导出；普通账号只能学习 |
| 学科 / 分类 | 学习阶段（IGCSE / A-Level AS / A-Level A2）与学科由管理员在「🧩 学科」页后台配置；每个学科下分词汇 / 知识点 / 题库 / 考核 |
| 词汇分组 | 按学科与分类分组管理（如 IGCSE 英语 · 词汇） |
| 批量导入 | 一行一个单词，格式见下方 |
| 🎴 闪卡模式 | 翻转卡片记忆，标记「记住了 / 还没记住」 |
| ✍️ 拼写挑战 | 看中英文释义写单词，回车校验（仅词汇） |
| 🎯 选择闯关 | 四选一，答错高亮正确答案（仅知识点） |
| 🚧 题库 / 考核 | 建设中，后续版本开放 |
| 🔊 发音 | 有道真人音频（美音/英音），后端同源代理，无需本地语音包 |
| 🔤 音标 | 美式 / 英式音标，跟随顶部开关显示，自动补全并入库 |
| 🔄 遗忘曲线 | L0–L8 九级，按间隔自动安排复习 |
| 👑 账号管理 | 页面内授予/取消管理员；🧩 学科管理（阶段与学科增删改） |
| 📱 手机适配 | 768px / 420px 断点，按钮触摸高度 ≥44px |
| ⚡ 数据备份 | JSON v3：全库 / 单分组 / 我的进度三种备份；导入支持合并与替换，可先快照再导入 |
| 🧹 导入去重 | 文本批量导入与 JSON 合并都按单词去重，重复内容跳过并计数 |

---

## 技术栈

**后端（本地开发）**：Node.js 20 + Express 4 + sql.js（SQLite 纯 JS 实现）+ JWT + bcryptjs
**后端（线上）**：Cloudflare Pages Functions + D1 + Hono + jose（PBKDF2 密码哈希）
**前端**：Vue 3 + Vue Router + Vite

> 选择 `sql.js` 是为了零原生依赖，部署时不需要编译 sqlite3。
> 线上改用 D1：函数型托管的容器磁盘是临时的（`/tmp`），休眠/重新部署会被回收，数据必须放托管数据库。

---

## 目录结构

```
vocab-app/
├── server.js               # Express 入口（本地开发用）
├── db.js                   # sql.js 初始化与字段迁移（本地开发用）
├── middleware.js           # JWT 认证（本地开发用）
├── spaced-repetition.js    # 遗忘曲线：间隔表与升降级（本地开发用）
├── schema.sql              # D1 建表脚本
├── functions/api/[[path]].js  # Pages Functions 入口，/api/* 交给 Hono
├── cf/                     # 线上后端（D1 版）
│   ├── db.js               # D1 查询封装
│   ├── schema.js           # 首次访问兜底建表
│   ├── auth.js             # PBKDF2 + JWT + 权限中间件
│   ├── srs.js              # 遗忘曲线（与本地版逻辑一致）
│   ├── phonetic.js         # 音标查询/合成/后台补全
│   ├── audio.js            # 发音代理 + 边缘缓存
│   ├── ctx.js / routes/    # 路由拆分：account/groups/review/io/media
├── build.sh                # 旧部署（火山）构建脚本
├── execution-config.json   # 旧部署运行时配置
├── 优化记录.MD              # 每次改动的根因与验证记录
├── client/                 # Vue 3 前端
│   ├── index.html
│   ├── vite.config.js      # 构建输出到 client/dist，dev 代理 /api
│   ├── public/_routes.json # 仅 /api/* 走 Functions，静态资源直出
│   └── src/
│       ├── App.vue         # 导航（含发音开关、管理员入口）
│       ├── api.js          # 接口封装
│       ├── speech.js       # 发音：真人音频优先 + TTS 兜底
│       ├── session.js      # 登录态与角色
│       ├── style.css       # 全局样式与手机断点
│       ├── router/index.js
│       └── views/
│           ├── Login.vue   # 登录 / 注册
│           ├── Home.vue    # 首页统计
│           ├── Groups.vue  # 学科 · 分类下的分组列表
│           ├── Words.vue   # 条目列表、导入、添加
│           ├── Play.vue    # 玩法（闪卡 / 拼写 / 选择）
│           ├── Review.vue  # 今日复习
│           └── Admin.vue   # 账号管理（仅管理员）
└── public/                 # 前端构建产物（不入库）
```

---

## 本地运行

### 1. 安装依赖

```bash
cd vocab-app
npm install

cd client
npm install
```

### 2. 启动后端（端口 8000）

> 本地 Express 版已与线上对齐：含学科/分类、起始页、续学进度与导入导出 v3。
> 数据库文件位于 `TMPDIR`（未设置时为项目下 `data/vocab.db`）。

```bash
cd vocab-app
node server.js
# 或 npm start
```

### 3. 启动前端开发服务器（端口 5173，自动代理 /api）

```bash
cd vocab-app/client
npm run dev
```

打开 http://localhost:5173

### 4. 生产构建

```bash
cd vocab-app/client
npm run build     # 产物输出到 vocab-app/client/dist（Cloudflare Pages 用这个目录）
```

若要用 Express 一体化预览（`server.js` 从 `public/` 托管），把产物同步过去：

```bash
cp -R client/dist/* public/     # Windows: xcopy client\dist public /E /Y
node server.js
```

### 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `8000` | 服务监听端口 |
| `JWT_SECRET` | 内置默认值 | 生产环境建议覆盖 |
| `TMPDIR` / `TEMP` | 系统临时目录 | 数据库文件目录 |

---

## 账号与权限

- **第一个注册的账号自动成为管理员**（数据库中没有任何管理员时）
- 管理员在 `👑 账号` 页面可以把其他账号设为管理员 / 取消管理员
- 不允许取消最后一个管理员
- 前端隐藏管理按钮，**后端同时强校验**（非管理员调用写接口返回 403）

| 操作 | 管理员 | 普通账号 |
|------|:------:|:--------:|
| 新建/编辑/删除分组 | ✅ | ❌ |
| 添加/删除/批量导入单词 | ✅ | ❌ |
| 导出/导入 JSON | ✅ | ❌ |
| 账号管理 | ✅ | ❌ |
| 学习、复习、词汇/知识点玩法 | ✅ | ✅ |

---

## 词汇导入格式

一行一个单词：

```
单词@英文解释<br>中文解释
```

示例：

```
acceleration@Rate of change of velocity<br>加速度：速度的变化率
thermocouple@A temperature sensor made of two metals<br>热电偶：由两种金属组成测温元件
```

- `<br>` 分隔英文释义与中文释义，不写 `<br>` 则整段视为英文释义
- 导入后会在后台自动补全美式/英式音标

---

## 备份与恢复（JSON v3）

| 类型 | 入口 | 内容 |
|------|------|------|
| 全库备份 | 学科分类页「⚡ 全库备份」（管理员） | 全部分组、条目、音标、**本人**学习记录、续学进度、起始页设置 |
| 单分组备份 | 分组内「💾 导出本组」（管理员） | 该分组内容 + 该组相关进度 |
| 我的进度 | 学科分类页「💾 备份我的进度」 | 只有本人学习记录与进度，不含词库（所有账号可用） |

导入流程：选文件 → **预检**（显示新增/更新/将清空数量）→ 选模式 → 导入。

- **合并**（默认）：分组按 `阶段 + 学科 + 分类 + 名称` 匹配；组内单词按小写单词匹配。
  已存在时更新英文/中文释义，音标只在现值为空时补，不覆盖已有发音数据。
  全库导入会同时按 key 补齐阶段/学科配置（不覆盖已有改名）。
- **替换**：全库替换会清空六张表；单分组替换只清该分组（含该组的学习记录与进度）。
- 「先备份再导入」会先把当前全库下载成 `study-snapshot-日期.json`，再执行导入。
- 合并导入按 `word_id` 映射还原学习记录；单独的进度文件按
  `阶段 + 学科 + 分类 + 分组名 + 小写单词` 定位，改库重建后也能对上。
- 单次限制：分组 ≤ 200、条目 ≤ 20000；超出请分批导入。

---

## 发音与音标

**发音**（`client/src/speech.js` + `GET /api/audio`）

服务端三级链路（`server.js`）：

1. **有道真人录音**：`dict.youdao.com/dictvoice?audio=...&type=1|2`
2. **清洗后重试有道**：去掉括号/句点再试，如 `emf (electromotive force)` → `emf`
3. **百度 TTS 兜底**：`fanyi.baidu.com/gettts`，覆盖有道没有录音的词组（合成音）
4. 全部失败才返回 404，前端回落浏览器 TTS

响应头 `X-Audio-Source` 会标明本次用的是 `youdao` / `baidu`，便于排查。
音频按 `accent:word` 缓存在内存（上限 800 条），命中后毫秒级返回。

> 为什么要后端代理：浏览器直连第三方域名常被拦，且很多机器 Chrome 只枚举出中文语音，
> 直连失败 + TTS 无英文 voice 的表现就是「点了没声音、也不报错」。

**音标**（`GET /api/phonetic`）

- 数据源：有道词典 `jsonapi`，返回 `usphone` / `ukphone`
- 导入/新增单词后后台异步补全并写入 `words.us_phone / uk_phone`
- 管理员可点「🔤 补全音标」批量补充历史数据
- 页面按顶部 🇺🇸 / 🇬🇧 开关显示对应音标

---

## 复习算法（艾宾浩斯）

`spaced-repetition.js` 中的间隔表（单位：小时）：

| 等级 | 间隔 | 说明 |
|------|------|------|
| L0 | 0 | 刚学完 |
| L1 | 0.083 | 5 分钟 |
| L2 | 0.5 | 30 分钟 |
| L3 | 12 | 12 小时 |
| L4 | 24 | 1 天 |
| L5 | 48 | 2 天 |
| L6 | 96 | 4 天 |
| L7 | 168 | 7 天 |
| L8 | 360 | 15 天（掌握） |

- 答对：等级 +1（最高 L8，标记「已掌握」）
- 答错：等级 -1（最低 L1）
- 未学过的词也会出现在「今日复习」，首次答题时自动创建学习记录

---

## API 一览

| 方法 | 路径 | 权限 | 说明 |
|------|------|------|------|
| POST | `/api/register` | 公开 | 注册（首个用户成为管理员） |
| POST | `/api/login` | 公开 | 登录 |
| GET | `/api/me` | 登录 | 当前用户信息 |
| GET | `/api/users` | 管理员 | 账号列表 |
| POST | `/api/users/:id/role` | 管理员 | 设置角色 |
| GET | `/api/stages` | 登录 | 阶段列表 |
| POST | `/api/stages` | 管理员 | 新建阶段 |
| PUT | `/api/stages/:id` | 管理员 | 编辑阶段 |
| DELETE | `/api/stages/:id` | 管理员 | 删除阶段（需先清空学科） |
| GET | `/api/subjects` | 登录 | 学科列表（`?stage=` 过滤） |
| POST | `/api/subjects` | 管理员 | 新建学科 |
| PUT | `/api/subjects/:id` | 管理员 | 编辑学科 |
| DELETE | `/api/subjects/:id` | 管理员 | 删除学科（需先清空分组） |
| GET | `/api/groups` | 登录 | 共享分组列表 |
| POST | `/api/groups` | 管理员 | 新建分组 |
| PUT | `/api/groups/:id` | 管理员 | 编辑分组 |
| DELETE | `/api/groups/:id` | 管理员 | 删除分组 |
| GET | `/api/groups/:id/words` | 登录 | 单词列表（含本人进度） |
| POST | `/api/groups/:id/words` | 管理员 | 添加单词 |
| POST | `/api/groups/:id/words/import` | 管理员 | 批量导入 |
| PUT | `/api/words/:id` | 管理员 | 编辑单词 |
| DELETE | `/api/words/:id` | 管理员 | 删除单词 |
| GET | `/api/review/due` | 登录 | 待复习单词 |
| POST | `/api/review/submit` | 登录 | 提交答题结果 |
| POST | `/api/review/reset/:wordId` | 登录 | 重置进度 |
| GET | `/api/stats` | 登录 | 学习统计 |
| GET | `/api/export` | 管理员 | 导出 JSON（`scope=full\|group`，含进度） |
| GET | `/api/export/progress` | 登录 | 导出本人学习进度 |
| POST | `/api/import/preview` | 管理员 | 导入预检，只统计不写库 |
| POST | `/api/import` | 管理员 | 导入 JSON（`mode=merge\|replace`） |
| POST | `/api/import/progress` | 登录 | 恢复本人学习进度 |
| GET | `/api/phonetic?word=` | 登录 | 查询音标 |
| POST | `/api/phonetics/fill` | 管理员 | 批量补全音标 |
| GET | `/api/audio?word=&accent=` | 公开 | 发音音频代理 |
| GET | `/api/health` | 公开 | 健康检查 |

---

## 部署

### 方案一：Cloudflare Pages + D1（当前线上，数据持久）

前端静态资源与 `/api/*` 都跑在 Cloudflare Pages 上，数据存 D1（服务端 SQLite）。
不再依赖容器临时磁盘，休眠、重新部署、换实例都不会丢账号和词库。

**1. 推送代码到 GitHub**

Pages 的 Git 集成只支持 GitHub / GitLab：

```bash
git remote add github https://github.com/<你的账号>/word-master.git
git push -u github master
```

**2. 建 D1 数据库**

Cloudflare 控制台 → Workers & Pages → D1 → 创建数据库，名称 `study-db`。
（也可用命令行：`npx wrangler d1 create study-db`）

建表二选一：

- 什么都不做——后端首次请求会自动 `CREATE TABLE IF NOT EXISTS`
- 或手动执行：`npx wrangler d1 execute vocab-db --remote --file=./schema.sql`

**3. 建 Pages 项目**

Cloudflare 控制台 → Workers & Pages → 创建 → Pages → 连接到 Git：

| 配置项 | 值 |
|--------|-----|
| 构建命令 | `npm run build` |
| 构建输出目录 | `client/dist` |
| 根目录 | `/`（默认） |

> 仓库里**不要**放 `wrangler.toml`：一旦存在，Cloudflare 会接管绑定与环境变量，
> 控制台里的「添加」会变灰不可点。本项目统一用控制台管理绑定。

**4. 绑定 D1**

Pages 项目 → 设置 → 绑定 → 添加 → D1 数据库：

- 变量名：`DB`
- 数据库：`study-db`

绑定后必须重新部署一次才生效。

**5. 环境变量（可选但建议）**

| 变量 | 说明 |
|------|------|
| `JWT_SECRET` | 换成随机长字符串，避免默认密钥 |
| `PBKDF2_ITERATIONS` | 默认 100000；若免费版报 CPU 超限可调低到 25000 |

**6. 恢复数据**

打开新域名 → 注册账号（第一个注册者自动是管理员）→ 分组页「📥 导入 JSON」→
选择旧站导出的 JSON，词库、音标、学习记录会一次性恢复。

**本地调试 Cloudflare 版本**

```bash
npm run cf:dev
# 打开 http://127.0.0.1:8788，本地 D1 存在 .wrangler/state（不入库）
```

---

### 方案二：火山 FunctionWeb（旧站，数据不持久）

> ⚠️ 该方案数据库文件位于容器 `/tmp`，容器休眠/重新部署即被回收，账号与词库会清空。
> 仅作为旧站保留，不要再用于正式数据。

`build.sh` 流程：

```bash
npm ci                    # 后端依赖
cd client && npm ci && npm run build
cd .. && npm prune --omit=dev
mkdir -p dist/public
cp server.js db.js middleware.js spaced-repetition.js package*.json dist/
cp -R node_modules dist/node_modules
cp -R client/dist/* dist/public/
cp run.sh dist/run.sh
```

运行：`PORT=8000 node dist/server.js`

---

## 常见问题

**Q：点击 🔊 没有声音？**
A：确认网络可访问；音源为有道在线音频。若仍无声，打开 F12 看 `/api/audio` 请求状态码。

**Q：重新部署后账号和单词都没了？**
A：旧站（火山 FunctionWeb）的数据库文件在容器 `/tmp`，容器休眠或重新部署就会被回收。
现在线上已改为 Cloudflare Pages + D1，数据存在托管数据库，不会再丢。
旧站仍可用「⚡ 导出备份」保存 JSON，在新站「📥 导入 JSON」恢复。

**Q：孩子账号看不到词库？**
A：请确认后端为共享词库版本（`GET /api/groups` 不按用户过滤），并让孩子账号先登录一次。

**Q：为什么不用浏览器自带语音？**
A：Windows/Chrome 经常只枚举出中文语音，英文文本会静默不发声。故改为真人音频优先、TTS 兜底。

---

## 变更记录

每次改动的根因、方案与验证数据见 [优化记录.MD](./优化记录.MD)。
