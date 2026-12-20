import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

test.beforeEach(async ({ browserName }) => {
  await epic('可访问性')
  await feature('e2e/a11y')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/** 扫描真实渲染结果，并确保规则确实执行而不是扫到空页面。 */
async function expectNoBlockingViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.passes.length).toBeGreaterThan(0)

  const summary = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(
      (violation) =>
        `${violation.id} (${violation.impact ?? 'unknown'}, ${String(violation.nodes.length)} node(s)): ${violation.help}`,
    )
  expect(summary).toEqual([])
}

interface A11yPage {
  name: string
  path: string
  unauthenticated?: boolean
  ready: (page: Page) => Locator
}

const a11yPages: readonly A11yPage[] = [
  {
    name: '登录页',
    path: '/login',
    unauthenticated: true,
    ready: (page) => page.getByRole('heading', { level: 1 }),
  },
  {
    name: '首页',
    path: '/',
    ready: (page) => page.getByRole('heading', { level: 1 }),
  },
  {
    // 外壳重设计后待办/日历页不再声明 h1，改用页面唯一区域作就绪断言。
    name: '待办页',
    path: '/todos',
    ready: (page) => page.getByRole('region', { name: '待办筛选工具' }),
  },
  {
    name: '日历页',
    path: '/calendar',
    ready: (page) => page.getByRole('region', { name: '日历工具栏' }),
  },
]

for (const entry of a11yPages) {
  test(`${entry.name}无 serious / critical 级可访问性违规`, async ({ page }) => {
    if (entry.unauthenticated === true) {
      // 默认 mock 会话已登录；仅登录页用例改为未登录响应，避免守卫重定向。
      await page.route('**/api/auth/refresh/', async (route) => {
        await route.fulfill({ status: 401, body: '{}' })
      })
    }
    await page.goto(entry.path)
    // 首次访问触发 Vite 按需编译，冷编译可能超过全局 15s 断言超时，
    // 故对页面就绪断言单独放宽到 30s。
    await expect(entry.ready(page)).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle')
    await expectNoBlockingViolations(page)
  })
}

test('便签抽屉无 serious / critical 级可访问性违规', async ({ page }) => {
  await page.goto('/')
  await page.locator('[data-test="app-header-sticky-notes"]').click()
  await expect(page.locator('.global-sticky-note-drawer')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expectNoBlockingViolations(page)
})
