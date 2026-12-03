import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Cloudflare Pages 构建输出：client/dist
// 本地 Express 版本仍从 ../public 读取（见 server.js），因此这里改为独立目录
export default defineConfig({
  plugins: [vue()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8000'
    }
  }
})
