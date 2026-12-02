import { expect, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT, mockTopLevelTodo } from './support'

test.beforeEach(async ({ browserName }) => {
  await epic('待办')
  await feature('e2e/todos')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/**
 * 待办页交互。
 *
 * mock 数据固定返回同一条示例待办（id 为 0），因此断言集中在视图切换、
 * query 还原与对话框校验上，不做「新建后条数增加」这类依赖持久化的断言。
 */
test.describe('待办', () => {
  test.use({ viewport: DESKTOP_VIEWPORT })

  test('看板与列表视图互相切换并渲染卡片', async ({ page }) => {
    // 示例待办会被当成子任务，这里用夹具换成顶层待办，验证卡片在两种视图里都能渲染。
    await mockTopLevelTodo(page)
    await page.goto('/todos')

    await expect(page.locator('[data-test="todo-board"]')).toBeVisible()
    await expect(page.locator('[data-test="todo-board-column-pending"]')).toBeVisible()
    await expect(page.locator('[data-test="todo-board-column-in_progress"]')).toBeVisible()
    await expect(page.locator('[data-test="todo-board-column-done"]')).toBeVisible()
    await expect(page.locator('[data-test="todo-item-1"]').first()).toBeVisible()

    await page.locator('[data-test="todo-mode-list"]').click()
    await expect(page.locator('[data-test="todo-virtual-scroll"]')).toBeVisible()
    await expect(page.locator('[data-test="todo-group-today"]')).toBeVisible()
    await expect(page.locator('[data-test="todo-item-1"]').first()).toBeVisible()

    await page.locator('[data-test="todo-mode-board"]').click()
    await expect(page.locator('[data-test="todo-board"]')).toBeVisible()
    await expect(page.locator('[data-test="todo-item-1"]').first()).toBeVisible()
  })

  test('时间筛选从 query 还原，非法值回退到全部', async ({ page }) => {
    await page.goto('/todos?view=today')
    await expect(page.locator('[data-test="todo-view-today"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    // `view` query 只承载时间筛选（全部 / 今天 / 本周 / 待定），非法取值回退到「全部」；
    // 列表与看板模式由工具栏按钮与本地偏好控制，不属于 query 语义。
    await page.goto('/todos?view=board')
    await expect(page.locator('[data-test="todo-view-all"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // 未保存过视图偏好时默认进入看板，因此非法时间筛选下仍展示看板。
    await expect(page.locator('[data-test="todo-board"]')).toBeVisible()

    await page.goto('/todos?view=xxx')
    await expect(page.locator('[data-test="todo-view-all"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('新建面板校验空标题，关闭未保存内容需确认', async ({ page }) => {
    await page.goto('/todos')
    await page.locator('[data-test="todo-create"]').click()

    await expect(page.locator('#todo-edit-form')).toBeVisible()
    await expect(page.getByRole('dialog').getByText('新建待办', { exact: true })).toBeVisible()

    await page.locator('[data-test="todo-save"]').click()
    await expect(page.getByText('请输入待办标题。')).toBeVisible()

    await page.locator('[data-test="todo-edit-title"] input').fill('e2e 临时待办')
    await page.getByRole('button', { name: '关闭待办编辑' }).click()

    await expect(page.getByText('放弃未保存的修改？')).toBeVisible()
    await page.locator('[data-test="todo-discard-cancel"]').click()
    await expect(page.getByText('放弃未保存的修改？')).toBeHidden()
    await expect(page.locator('#todo-edit-form')).toBeVisible()

    await page.getByRole('button', { name: '关闭待办编辑' }).click()
    await page.locator('[data-test="todo-discard-confirm"]').click()
    await expect(page.locator('#todo-edit-form')).toBeHidden()
  })

  test('编辑面板带出原值并可校验清空后的标题', async ({ page }) => {
    // 示例待办的 parent_id 为 0（会被当作子任务），用夹具换成真实顶层待办后再点卡片。
    await mockTopLevelTodo(page)
    await page.goto('/todos')

    await page.locator('[data-test="todo-edit"]').first().click()
    await expect(page.locator('#todo-edit-form')).toBeVisible()
    await expect(page.getByRole('dialog').getByText('编辑待办', { exact: true })).toBeVisible()

    const titleInput = page.locator('[data-test="todo-edit-title"] input')
    await expect(titleInput).toHaveValue('整理书架')

    await titleInput.fill('')
    await page.locator('[data-test="todo-save"]').click()
    await expect(page.getByText('请输入待办标题。')).toBeVisible()

    // 清空标题已构成未保存修改，关闭时需要二次确认。
    await page.getByRole('button', { name: '关闭待办编辑' }).click()
    await expect(page.getByText('放弃未保存的修改？')).toBeVisible()
    await page.locator('[data-test="todo-discard-confirm"]').click()
    await expect(page.locator('#todo-edit-form')).toBeHidden()
  })
})
