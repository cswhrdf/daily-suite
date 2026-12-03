import { expect, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import {
  DESKTOP_VIEWPORT,
  MOBILE_VIEWPORT,
  STICKY_NOTE_DRAWER,
  openStickyNoteDrawer,
} from './support'

test.beforeEach(async ({ browserName }) => {
  await epic('基础设施')
  await feature('e2e/navigation')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/** 主导航：桌面侧边栏、移动底部导航与顶栏全局动作。 */
test.describe('主导航', () => {
  test.describe('桌面侧边导航', () => {
    test.use({ viewport: DESKTOP_VIEWPORT })

    test('在首页 / 待办 / 日历之间切换', async ({ page }) => {
      await page.goto('/')
      await expect(page.locator('[data-test="home-panel-todos"]')).toBeVisible()

      const drawer = page.getByRole('navigation', { name: '主导航' })
      await expect(drawer).toBeVisible()

      await drawer.getByRole('link', { name: '待办' }).click()
      await expect(page).toHaveURL(/\/todos$/)
      await expect(page.getByRole('heading', { name: '待办 · 任务流转矩阵' })).toBeVisible()

      await drawer.getByRole('link', { name: '日历' }).click()
      await expect(page).toHaveURL(/\/calendar/)
      await expect(page.getByRole('heading', { name: '日历 · 时间全景视图' })).toBeVisible()

      await drawer.getByRole('link', { name: '首页' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expect(page.locator('[data-test="home-panel-todos"]')).toBeVisible()
    })
  })

  test.describe('移动底部导航', () => {
    test.use({ viewport: MOBILE_VIEWPORT })

    test('在首页 / 待办 / 日历之间切换', async ({ page }) => {
      await page.goto('/')
      await expect(page.locator('[data-test="home-panel-todos"]')).toBeVisible()

      const bottomNav = page.locator('.v-bottom-navigation')
      await expect(bottomNav).toBeVisible()

      await bottomNav.getByRole('link', { name: '待办' }).click()
      await expect(page).toHaveURL(/\/todos$/)
      await expect(page.getByRole('heading', { name: '待办 · 任务流转矩阵' })).toBeVisible()

      await bottomNav.getByRole('link', { name: '日历' }).click()
      await expect(page).toHaveURL(/\/calendar/)
      await expect(page.locator('[data-test="calendar-day-view"]')).toBeVisible()

      await bottomNav.getByRole('link', { name: '首页' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expect(page.locator('[data-test="home-panel-todos"]')).toBeVisible()
    })
  })

  test.describe('顶栏全局便签入口', () => {
    test.use({ viewport: DESKTOP_VIEWPORT })

    test('点击便签图标打开并关闭便签抽屉', async ({ page }) => {
      await page.goto('/')
      await openStickyNoteDrawer(page)

      await expect(page.getByRole('heading', { name: '便签', exact: true })).toBeVisible()

      await page.locator('[data-test="sticky-note-drawer-close"]').click()
      await expect(page.locator(STICKY_NOTE_DRAWER)).not.toHaveClass(/v-navigation-drawer--active/)
    })
  })
})
