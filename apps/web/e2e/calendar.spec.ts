import { expect, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT, MOBILE_VIEWPORT, localDayKey } from './support'

test.beforeEach(async ({ browserName }) => {
  await epic('日程')
  await feature('e2e/calendar')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/** 日历页：默认视图、query 还原、视图切换与新建日程校验。 */
test.describe('日历', () => {
  test.describe('桌面视图', () => {
    test.use({ viewport: DESKTOP_VIEWPORT })

    test('默认月视图并可切换到周 / 日', async ({ page }) => {
      await page.goto('/calendar')

      await expect(page.locator('[data-test="calendar-month-view"]')).toBeVisible()
      await expect(page.locator('[data-test="calendar-view-month"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      )

      await page.locator('[data-test="calendar-view-week"]').click()
      await expect(page.locator('[data-test="calendar-week-view"]')).toBeVisible()
      await expect(page).toHaveURL(/view=week/)
      await expect(page.locator('[data-test="calendar-view-week"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      )

      await page.locator('[data-test="calendar-view-day"]').click()
      await expect(page.locator('[data-test="calendar-day-view"]')).toBeVisible()
      await expect(page).toHaveURL(/view=day/)
    })

    test('周视图与日期从 query 还原', async ({ page }) => {
      await page.goto('/calendar?view=week&date=2026-11-25')

      await expect(page.locator('[data-test="calendar-week-view"]')).toBeVisible()
      await expect(page.locator('[data-test="calendar-view-week"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    })

    test('新建日程对话框校验标题与结束时间顺序', async ({ page }) => {
      await page.goto('/calendar')
      await page.locator('[data-test="calendar-create"]').click()

      await expect(page.locator('[data-test="event-edit-title"]')).toBeVisible()

      await page.locator('[data-test="event-edit-save"]').click()
      await expect(page.getByText('请输入日程标题。')).toBeVisible()

      const today = localDayKey()
      await page.locator('[data-test="event-edit-title"] input').fill('e2e 日程')
      await page.locator('[data-test="event-edit-starts-at"] input').fill(`${today}T10:00`)
      await page.locator('[data-test="event-edit-ends-at"] input').fill(`${today}T09:00`)
      await page.locator('[data-test="event-edit-save"]').click()

      await expect(page.getByText('结束时间必须晚于开始时间。')).toBeVisible()
    })
  })

  test.describe('移动视图', () => {
    test.use({ viewport: MOBILE_VIEWPORT })

    test('小屏默认进入日视图', async ({ page }) => {
      await page.goto('/calendar')

      await expect(page.locator('[data-test="calendar-day-view"]')).toBeVisible()
      await expect(page.locator('[data-test="calendar-view-day"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    })
  })
})
