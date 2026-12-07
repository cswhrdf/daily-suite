import { expect, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT } from './support'

test.beforeEach(async ({ browserName }) => {
  await epic('聚合与搜索')
  await feature('e2e/home')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/** 首页聚合面板与全局快捷新建入口。 */
test.describe('首页', () => {
  test.use({ viewport: DESKTOP_VIEWPORT })

  test('渲染今日待办、今日日程、迷你月历与扩展坞', async ({ page }) => {
    await page.goto('/')

    await expect(page.locator('[data-test="home-panel-todos"]')).toBeVisible()
    await expect(page.getByRole('heading', { name: '今日待办' })).toBeVisible()
    await expect(page.locator('[data-test="home-panel-events"]')).toBeVisible()
    await expect(page.getByRole('heading', { name: '今日日程' })).toBeVisible()
    await expect(page.locator('[data-test="home-panel-calendar"]')).toBeVisible()
    await expect(page.locator('[data-test="home-panel-dock"]')).toBeVisible()
  })

  test('点击迷你月历日期跳转日历日视图并还原 query', async ({ page }) => {
    await page.goto('/')

    // 只取当前月份内的格子，避免点到补位的相邻月份日期。
    const cell = page
      .locator('[data-test^="mini-calendar-date-"]:not(.mini-calendar-day-outside)')
      .first()
    await expect(cell).toBeVisible()

    const testId = await cell.getAttribute('data-test')
    expect(testId).not.toBeNull()
    const date = (testId ?? '').replace('mini-calendar-date-', '')
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    await cell.click()

    await expect(page).toHaveURL(new RegExp(`/calendar\\?date=${date}&view=day$`))
    await expect(page.locator('[data-test="calendar-day-view"]')).toBeVisible()
    await expect(page.locator('[data-test="calendar-view-day"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('快捷新建菜单仅包含便签 / 待办 / 日程三类', async ({ page }) => {
    await page.goto('/')

    // 快捷新建已移出顶栏，桌面端入口由首页页头提供。
    await page.getByRole('button', { name: '新建便签 / 待办 / 日程' }).click()

    const items = page.locator('[data-test^="quick-add-"]')
    await expect(items).toHaveCount(3)
    await expect(page.locator('[data-test="quick-add-sticky-note"]')).toContainText('新建便签')
    await expect(page.locator('[data-test="quick-add-todo"]')).toContainText('新建待办')
    await expect(page.locator('[data-test="quick-add-event"]')).toContainText('新建日程')
  })
})
