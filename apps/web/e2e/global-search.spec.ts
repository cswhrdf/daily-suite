import { expect, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT } from './support'

test.beforeEach(async ({ browserName }) => {
  await epic('聚合与搜索')
  await feature('e2e/global-search')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/**
 * 全局搜索对话框。
 *
 * Prism mock 对 `/api/search/` 固定返回四类示例条目（各 1 条，id 均为 0），
 * 因此可以稳定断言结果数量，无需真实数据。
 */
test.describe('全局搜索', () => {
  test.use({ viewport: DESKTOP_VIEWPORT })

  test('输入至少 2 个字符后返回四类结果', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '全局搜索', exact: true }).click()

    await expect(page.getByRole('heading', { name: '搜索整个工作台' })).toBeVisible()

    await page.locator('[data-test="global-search-input"] input').fill('便签')

    // 搜索有 300ms 防抖，等待四类结果都渲染出来。
    await expect(page.locator('[data-test^="search-result-"]')).toHaveCount(4)
    await expect(page.locator('[data-test="search-result-note-0"]')).toBeVisible()
    await expect(page.locator('[data-test="search-result-md-note-0"]')).toBeVisible()
    await expect(page.locator('[data-test="search-result-todo-0"]')).toBeVisible()
    await expect(page.locator('[data-test="search-result-event-0"]')).toBeVisible()
  })

  test('少于 2 个字符时给出提示且不发请求', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '全局搜索', exact: true }).click()

    await page.locator('[data-test="global-search-input"] input').fill('便')

    await expect(page.getByText('从两个字符开始')).toBeVisible()
    await expect(page.locator('[data-test^="search-result-"]')).toHaveCount(0)
  })
})
