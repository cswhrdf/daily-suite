import { defineConfig } from '@playwright/test'

// E2E 使用独立端口（默认 5401），与开发服务器 5400 分离；Vite 通过 VITE_PORT 读取该端口。
const PORT = process.env['E2E_PORT'] ?? '5401'
const BASE_URL = `http://127.0.0.1:${PORT}`

const isCI = process.env['CI'] === 'true'
// 真实后端冒烟（`E2E_REAL_BACKEND=1`，由 ci.yml 的 e2e_real 作业调用）：
// 不下发 Prism mock，webServer 改为拉起指向真实后端的 `pnpm dev`（默认代理 127.0.0.1:8000）。
const REAL_BACKEND = process.env['E2E_REAL_BACKEND'] === '1'

/**
 * Playwright E2E 配置。
 *
 * - 结果写入 `allure-results`（与 vitest 的 resultsDir 相同），CI 中作为单个
 *   artifact 上传，由 report.yml 与后端结果合并生成 Allure 报告。
 * - `webServer` 自行拉起开发环境：默认 mock 模式（`pnpm dev:mock`：Prism mock 跑在 4010，
 *   Vite 以 `--mode mock` 把 `/api` 代理到 4010），用例不依赖真实后端；
 *   设置 `E2E_REAL_BACKEND=1` 时改为 `pnpm dev`，由 Vite 把 `/api` 代理到真实后端。
 *   两种模式都由命令前缀 `VITE_PORT` 切到上面的独立端口，
 *   因此 E2E 与开发服务器（5400）互不占用。
 * - Prism 对 `/api/auth/refresh/` 只定义了 200 AccessToken 响应，守卫因此判定会话已恢复，
 *   访问 `/login` 会被重定向到首页，用例按此已登录初态断言。
 * - 本地复用已启动的 dev server（E2E 端口上的实例），CI 中每次都全新启动。
 * - dev server 是单实例 Vite，模块按需编译：并发 worker 过多会让首屏渲染超过默认
 *   断言超时（尤其是 FullCalendar 周 / 日视图首次编译），因此限制并发并放宽断言等待。
 */
export default defineConfig({
  testDir: './e2e',
  // 单实例 Vite 按需编译，并发 worker 会让 FullCalendar 周/日视图的首次编译
  // 互相抢占，导致首屏渲染超过断言超时而随机失败；串行运行保证结果确定。
  workers: 1,
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: [
    ['list'],
    [
      'allure-playwright',
      {
        outputFolder: 'allure-results',
        // 运行级环境信息：写入 environment.properties，随报告 Environment 页展示。
        // 浏览器信息用动态 label（见各 spec 的 browser 标签）标记，不在此静态写死。
        environmentInfo: {
          'Base URL': BASE_URL,
          CI: String(isCI),
        },
      },
    ],
  ],
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    // 插件运行时的有头/无头由 .vscode/settings.json 的 playwright.showBrowser 控制，
    // 此处显式无头，确保命令行直接运行测试时也是无头且行为一致。
    headless: true,
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
  webServer: {
    command: REAL_BACKEND ? `VITE_PORT=${PORT} pnpm dev` : `VITE_PORT=${PORT} pnpm dev:mock`,
    url: BASE_URL,
    reuseExistingServer: !isCI,
    timeout: 120_000,
  },
})
