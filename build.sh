#!/bin/sh
set -eu

export NPM_CONFIG_REGISTRY='https://registry.npmjs.org/'

# 1. 安装后端依赖
npm ci --registry='https://registry.npmjs.org/' --no-audit --no-fund

# 2. 构建前端
cd client
npm ci --registry='https://registry.npmjs.org/' --no-audit --no-fund
npm run build
cd ..

# 3. 清理开发依赖，只保留生产依赖
npm prune --omit=dev

# 4. 准备 dist 目录
mkdir -p dist/public

# 5. 复制后端源文件
cp server.js db.js middleware.js spaced-repetition.js package.json package-lock.json dist/

# 6. 复制运行时依赖（Node.js 模块）
cp -R node_modules dist/node_modules

# 7. 复制前端构建产物（vite 输出目录为 client/dist）
cp -R client/dist/* dist/public/

# 8. 复制启动脚本
cp run.sh dist/run.sh
chmod 755 dist/run.sh

echo "✅ Build complete. Output in dist/"
