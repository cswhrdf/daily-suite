import { expect, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT, openStickyNoteDrawer } from './support'

test.beforeEach(async ({ browserName }) => {
  await epic('便签')
  await feature('e2e/sticky-notes')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/**
 * 便签抽屉交互。
 *
 * Prism mock 无状态：新建便签后再次拉取仍返回同一份示例数据，且示例便签的
 * `is_archived` 恒为 true；因此不断言「新建后列表条数变化」，改为断言成功提示，
 * 并借助归档筛选让示例卡片进入可见列表后再校验菜单项。
 */
test.describe('便签抽屉', () => {
  test.use({ viewport: DESKTOP_VIEWPORT })

  test('快速新建提交后出现成功提示', async ({ page }) => {
    await page.goto('/')
    await openStickyNoteDrawer(page)

    await expect(page.getByRole('heading', { name: '此刻想记下什么？' })).toBeVisible()

    await page.locator('[data-test="sticky-note-quick-title"] input').fill('e2e 便签')
    await page
      .locator('[data-test="sticky-note-quick-content"] textarea')
      .fill('来自 e2e 的便签正文')
    await page.locator('[data-test="sticky-note-quick-submit"]').click()

    await expect(page.getByText('便签已保存。')).toBeVisible()
    // 提交成功后快速新建表单被重置，标题输入框恢复为空。
    await expect(page.locator('[data-test="sticky-note-quick-title"] input')).toHaveValue('')
  })

  test('归档视图可见卡片并暴露置顶与恢复菜单项', async ({ page }) => {
    await page.goto('/')
    await openStickyNoteDrawer(page)

    // 示例便签已被归档，默认（未归档）筛选下不可见，切到归档视图后才会渲染。
    await page.locator('[data-test="sticky-note-archive-toggle"]').click()
    const card = page.locator('[data-test="sticky-note-drawer-item-0"]')
    await expect(card).toBeVisible()

    await page.locator('[data-test="sticky-note-more-0"]').click()
    await expect(page.locator('[data-test="sticky-note-action-pin-0"]')).toBeVisible()
    await expect(page.locator('[data-test="sticky-note-action-restore-0"]')).toBeVisible()
    await expect(page.locator('[data-test="sticky-note-action-convert-0"]')).toBeVisible()
  })
})
