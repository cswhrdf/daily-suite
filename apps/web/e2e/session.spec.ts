import { expect, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { mockUnauthenticated } from './support'

test.beforeEach(async ({ browserName }) => {
  await epic('认证')
  await feature('e2e/session')
  await layer('e2e')
  await severity('critical')
  await label('browser', browserName)
})

/**
 * 登录与会话初态。
 *
 * mock 模式下 Prism 对 `/api/auth/refresh/` 返回 200，路由守卫据此判定会话已恢复，
 * 访问 `/login` 会被重定向到首页；需要未登录初态的用例改为返回 401。
 */
test.describe('登录与会话', () => {
  test('未登录访问 /login 停留登录页并渲染表单', async ({ page }) => {
    await mockUnauthenticated(page)
    await page.goto('/login')

    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByText('登录 Daily Suite')).toBeVisible()
    await expect(page.getByRole('textbox', { name: '用户名' })).toBeVisible()
    await expect(page.getByLabel('密码')).toBeVisible()
    await expect(page.getByRole('button', { name: '登录' })).toBeVisible()
  })

  test('已登录访问 /login 重定向到首页', async ({ page }) => {
    await page.goto('/login')

    // 守卫跳回首页：URL 归一为根路径，首页主标题与聚合面板完成渲染。
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: '全局搜索：便签 / 待办 / 日程' })).toBeVisible()
  })
})
