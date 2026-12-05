import { randomUUID } from 'node:crypto'

import { expect, type Locator, type Page, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT } from './support'

const USERNAME = 'note-e2e'
const PASSWORD = 'note-e2e-pass'
const NOTE_CREATE = '[data-test="note-create"]'
const NOTE_TITLE = '[data-test="note-title"] input'
const NOTE_EDITOR = '[data-test="note-markdown-editor"]'
const NOTE_SAVE = '[data-test="note-save"]'

/** 通过真实登录接口建立会话，并等待路由守卫回到首页。 */
async function login(page: Page): Promise<void> {
  await page.goto('/login')
  await expect(page).toHaveURL(/\/login$/)

  // 登录表单没有 data-test，使用现有单元测试与无障碍检查共同采用的控件名称。
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(USERNAME)
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD)
  const loginResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/auth/login/',
  )
  await page.getByRole('button', { name: '登录', exact: true }).click()
  expect((await loginResponse).ok()).toBe(true)

  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

/** 登录后进入笔记页，避免仅凭内存中的 Token 判断会话可用。 */
async function loginAndOpenNotes(page: Page): Promise<void> {
  await login(page)
  const listResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/notes/',
  )
  await page.goto('/notes')
  expect((await listResponse).ok()).toBe(true)
  await expect(page).toHaveURL(/\/notes$/)
  await expect(page.locator(NOTE_CREATE)).toBeVisible()
}

/** 随机标题用于隔离真实数据库中的历史数据与同账号的其他用例。 */
function uniqueTitle(scene: string): string {
  return `e2e-${scene}-${randomUUID()}`
}

/** 按唯一标题定位笔记列表项，不依赖会随数据库变化的后端主键。 */
function noteListItem(page: Page, title: string): Locator {
  return page.locator('[data-test^="note-select-"]').filter({ hasText: title })
}

/** 打开新建面板并填写标题，返回可随组件重建而自动重定位的编辑器。 */
async function startCreate(page: Page, title: string): Promise<Locator> {
  await page.locator(NOTE_CREATE).click()
  await page.locator(NOTE_TITLE).fill(title)
  const editor = page.locator(NOTE_EDITOR)
  await expect(editor).toBeVisible()
  return editor
}

/** 保存新建笔记，并同时验证真实响应、成功提示与列表结果。 */
async function saveNewNote(page: Page, title: string): Promise<void> {
  const createResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/notes/',
  )
  await page.locator(NOTE_SAVE).click()
  expect((await createResponse).ok()).toBe(true)

  await expect(page.getByText('笔记已创建。', { exact: true })).toBeVisible()
  await expect(noteListItem(page, title)).toBeVisible()
  await expect(page.locator(NOTE_TITLE)).toHaveValue(title)
}

/** 用普通 Markdown 正文创建笔记，供编辑、转义与删除场景复用。 */
async function createNote(page: Page, title: string, content: string): Promise<void> {
  const editor = await startCreate(page, title)
  await editor.fill(content)
  await saveNewNote(page, title)
}

/** 重新加载页面并读取服务端详情，避免把编辑器内存态误判为持久化结果。 */
async function reopenNote(page: Page, title: string): Promise<Locator> {
  await page.reload()
  const item = noteListItem(page, title)
  await expect(item).toBeVisible()
  await item.click()

  const editor = page.locator(NOTE_EDITOR)
  await expect(editor).toBeVisible()
  await expect(page.locator(NOTE_TITLE)).toHaveValue(title)
  return editor
}

/** 通过当前笔记的真实删除流程清理数据，并核对列表中已经不存在该标题。 */
async function deleteActiveNote(page: Page, title: string): Promise<void> {
  await expect(page.locator(NOTE_TITLE)).toHaveValue(title)
  await page.locator('[data-test="note-delete"]').click()
  const confirm = page.locator('[data-test="note-delete-confirm"]')
  await expect(confirm).toBeVisible()

  const deleteResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      /^\/api\/notes\/\d+\/$/.test(new URL(response.url()).pathname),
  )
  await confirm.click()
  expect((await deleteResponse).ok()).toBe(true)

  await expect(page.getByText('笔记已删除。', { exact: true })).toBeVisible()
  await expect(noteListItem(page, title)).toHaveCount(0)
}

test.beforeEach(async ({ browserName }) => {
  await epic('笔记')
  await feature('e2e/notes')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

/**
 * 二期笔记真实后端冒烟。
 *
 * 本文件不拦截认证或笔记接口；各场景独立登录，并在末尾删除自己创建的数据。
 */
test.describe('笔记', () => {
  test.use({ viewport: DESKTOP_VIEWPORT })

  test('登录成功后回到首页并可进入笔记页', async ({ page }) => {
    await loginAndOpenNotes(page)
  })

  test('新建含标题与列表的 Markdown 笔记并保存', async ({ page }) => {
    await loginAndOpenNotes(page)
    const title = uniqueTitle('新建')
    const editor = await startCreate(page, title)

    // 逐键输入触发 Tiptap 的 Markdown 输入规则，而不是把标记当作普通文本填入。
    await editor.click()
    await editor.pressSequentially('# E2E Heading')
    await editor.press('Enter')
    await editor.pressSequentially('- First item')
    await editor.press('Enter')
    await editor.pressSequentially('Second item')

    await saveNewNote(page, title)
    await expect(editor.locator('h1')).toHaveText('E2E Heading')
    await expect(editor.locator('li')).toHaveText(['First item', 'Second item'])

    await deleteActiveNote(page, title)
  })

  test('编辑正文后重新打开仍显示更新后的 Markdown', async ({ page }) => {
    await loginAndOpenNotes(page)
    const title = uniqueTitle('编辑')
    await createNote(page, title, 'Initial content')

    const editor = page.locator(NOTE_EDITOR)
    await editor.click()
    await editor.press('Control+A')
    await editor.pressSequentially('## Updated heading')
    await editor.press('Enter')
    await editor.pressSequentially('- Updated item')

    const updateResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        /^\/api\/notes\/\d+\/$/.test(new URL(response.url()).pathname),
    )
    await page.locator(NOTE_SAVE).click()
    expect((await updateResponse).ok()).toBe(true)
    await expect(page.getByText('笔记修改已保存。', { exact: true })).toBeVisible()

    const reopenedEditor = await reopenNote(page, title)
    await expect(reopenedEditor.locator('h2')).toHaveText('Updated heading')
    await expect(reopenedEditor.locator('li')).toHaveText('Updated item')

    await deleteActiveNote(page, title)
  })

  test('html_style 默认关闭时 HTML 仅作为文本保存', async ({ page }) => {
    await loginAndOpenNotes(page)
    const title = uniqueTitle('转义')
    const html = '<script>window.__e2eBad=1</script>\n\n<div onclick="bad()">x</div>'
    await createNote(page, title, html)

    const editor = await reopenNote(page, title)
    // 脚本与事件属性只能出现在文本中，不能成为编辑区内的可执行 DOM。
    await expect(editor).toContainText('<script>window.__e2eBad=1</script>')
    await expect(editor).toContainText('<div onclick="bad()">x</div>')
    await expect(editor.locator('script')).toHaveCount(0)
    await expect(editor.locator('[onclick]')).toHaveCount(0)
    expect(
      await page.evaluate(() => (window as Window & { __e2eBad?: number }).__e2eBad),
    ).toBeUndefined()

    await deleteActiveNote(page, title)
  })

  test('删除笔记后列表不再显示该标题', async ({ page }) => {
    await loginAndOpenNotes(page)
    const title = uniqueTitle('删除')
    await createNote(page, title, 'Note to remove')

    await deleteActiveNote(page, title)
  })
})
