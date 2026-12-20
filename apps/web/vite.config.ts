/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import vuetify from 'vite-plugin-vuetify'

// 联调真实后端：pnpm dev（默认 target http://127.0.0.1:8000）
// 联调 Prism mock：pnpm run dev:mock（--mode mock，target http://127.0.0.1:4010）
// 也可用 VITE_API_PROXY_TARGET 显式覆盖 target。
export default defineConfig(({ mode }) => ({
  // 开发服务器（5400）与 E2E mock 服务器（5401）可能并行运行，不能共用默认的
  // node_modules/.vite，否则后启动的 Vite 重新优化依赖会覆盖缓存，让先启动的
  // 服务器仍按旧 hash 请求依赖，浏览器报 504 Outdated Optimize Dep。
  cacheDir: mode === 'mock' ? 'node_modules/.vite-mock' : 'node_modules/.vite',
  plugins: [
    vue(),
    vuetify({
      autoImport: true,
      // 测试环境由 Vitest 处理 CSS，关闭 Vuetify 的 sass 虚拟模块，
      // 否则 virtual:plugin-vuetify:* 在 Node 侧无法解析。
      styles: mode === 'test' ? 'none' : { configFile: 'src/styles/settings.scss' },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // 端口默认 5400：Windows 侧 Hyper-V/WinNAT 存在端口保留区间（excludedportrange），
    // 实测覆盖 5000-53xx，导致 WSL2 无法把 5173 转发到 Windows localhost。
    // e2e 通过 VITE_PORT 切到独立端口（见 playwright.config.ts），避免与开发服务器互抢。
    port: Number(process.env['VITE_PORT'] ?? 5400),
    strictPort: true,
    // 监听 IPv4 全网卡：WSL2 会把 0.0.0.0 转发到 Windows localhost，
    // 且 localhost 与 127.0.0.1 两路可达。
    host: '0.0.0.0',
    // 开发期同源代理：浏览器只访问 Vite dev server，后端不需要 CORS。
    proxy: {
      '/api': {
        target:
          process.env['VITE_API_PROXY_TARGET'] ??
          (mode === 'mock' ? 'http://127.0.0.1:4010' : 'http://127.0.0.1:8000'),
        changeOrigin: true,
      },
    },
    watch: {
      // 覆盖率 / 测试产物位于 Vite 根内，allure-results 可累积十余万文件；
      // 不监听这些目录，避免开发与 e2e 期间持续扫描、重建导致的明显卡顿。
      ignored: ['**/allure-results/**', '**/test-results/**', '**/coverage/**'],
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.spec.ts'],
    setupFiles: ['tests/setup.ts'],
    // Allure 结果写入 apps/web/allure-results（相对 package 目录），
    // CI 中作为 artifact 上传，与 Playwright E2E 结果合并后由 report.yml 生成报告。
    // reporter 自动注册 Allure setup；此处仅显式注册应用测试插件。
    reporters: ['default', ['allure-vitest/reporter', { resultsDir: 'allure-results' }]],
    // Vuetify 的组件入口直接 import .css，需交给 Vite 转换而不是 Node 直接加载。
    server: {
      deps: {
        inline: ['vuetify'],
      },
    },
    coverage: {
      provider: 'v8',
      // json-summary 产出 coverage/coverage-summary.json（含 total 与逐文件百分比），
      // CI 用它判断覆盖率门禁并作为附件写入 Allure 结果。
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**/*.{ts,vue}'],
      exclude: [
        'src/api/schema.d.ts',
        'src/main.ts',
        // 纯类型声明文件没有可执行代码，不应纳入覆盖率统计。
        'src/shims-vue.d.ts',
        'src/vite-env.d.ts',
        'src/types/calendar.ts',
        'src/types/chipSelect.ts',
        'src/types/todo.ts',
      ],
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
}))
