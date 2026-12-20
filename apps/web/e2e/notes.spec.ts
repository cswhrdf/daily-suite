import { randomUUID } from 'node:crypto'

import { expect, type Locator, type Page, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT, mockUnauthenticated } from './support'

const USERNAME = 'note-e2e'
const PASSWORD = 'note-e2e-pass'
const NOTE_CREATE = '[data-test="note-create-browser"]'
// 新建后侧栏草稿行直接进入标题内联编辑，标题输入框在侧栏而不是正文区。
const NOTE_DRAFT_TITLE = '[data-test="note-draft-title"]'
const NOTE_EDITOR = '[data-test="note-markdown-editor"]'
const NOTE_SAVE = '[data-test="note-save"]'
const NOTE_BREADCRUMB = '[data-test="note-breadcrumb"]'
const FOLDER_CREATE = '[data-test="folder-create"]'
// 根级新建文件夹与新建笔记统一走行内草稿，名称在侧栏草稿行里输入。
const FOLDER_DRAFT_TITLE = '[data-test="folder-draft-title"]'
const NOTES_TREE_ROOT = '[data-test="notes-tree-root"]'

/** 通过真实登录接口建立会话，并等待路由守卫回到首页。 */
async function login(page: Page): Promise<void> {
  // mock 下 Prism 的 refresh 恒返回 200，会让 /login 被守卫重定向回首页；
  // 先改为 401 停到登录页，再用真实登录接口建立内存 Token。
  await mockUnauthenticated(page)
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
  // 登录后 Token 只在内存中；后续整页导航需恢复 refresh 的 200 mock，
  // 否则守卫会重新探测会话并被 401 重定向回登录页。
  await page.unroute('**/api/auth/refresh/')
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

/** 打开新建面板，填写侧栏草稿标题并确认：确认标题即创建空正文笔记。 */
async function startCreate(page: Page, title: string): Promise<Locator> {
  await page.locator(NOTE_CREATE).click()
  const titleInput = page.locator(NOTE_DRAFT_TITLE)
  await expect(titleInput).toBeVisible()
  await titleInput.fill(title)
  const createResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/notes/',
  )
  await titleInput.press('Enter')
  expect((await createResponse).ok()).toBe(true)

  await expect(page.getByText('笔记已创建。', { exact: true })).toBeVisible()
  const item = noteListItem(page, title)
  await expect(item).toBeVisible()
  await expect(item).toContainText(title)
  const editor = page.locator(NOTE_EDITOR)
  await expect(editor).toBeVisible()
  return editor
}

/** 保存对已创建笔记正文的修改，并验证真实更新响应与提示。 */
async function saveNoteChanges(page: Page, title: string): Promise<void> {
  const updateResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      /^\/api\/notes\/\d+\/$/.test(new URL(response.url()).pathname),
  )
  await page.locator(NOTE_SAVE).click()
  expect((await updateResponse).ok()).toBe(true)

  await expect(page.getByText('笔记修改已保存。', { exact: true })).toBeVisible()
  await expect(noteListItem(page, title)).toBeVisible()
}

/** 先以标题创建空笔记再写入普通 Markdown 正文，供编辑、转义与删除场景复用。 */
async function createNote(page: Page, title: string, content: string): Promise<void> {
  const editor = await startCreate(page, title)
  await editor.fill(content)
  await saveNoteChanges(page, title)
}

/** 重新加载页面并读取服务端详情，避免把编辑器内存态误判为持久化结果。 */
async function reopenNote(page: Page, title: string): Promise<Locator> {
  await page.reload()
  const item = noteListItem(page, title)
  await expect(item).toBeVisible()
  await item.click()

  const editor = page.locator(NOTE_EDITOR)
  await expect(editor).toBeVisible()
  await expect(page.locator(NOTE_BREADCRUMB)).toBeVisible()
  return editor
}

/** 通过侧栏右键菜单删除当前笔记，并核对列表中已经不存在该标题。 */
async function deleteActiveNote(page: Page, title: string): Promise<void> {
  const item = noteListItem(page, title).first()
  await expect(item).toBeVisible()
  await item.click({ button: 'right' })

  const deleteItem = page.locator('[data-test^="note-menu-delete-"]:visible').first()
  await expect(deleteItem).toBeVisible()
  await deleteItem.click()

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

/** 按唯一名称定位文件夹行内的选择按钮，不依赖会随数据库变化的后端主键。 */
function folderSelect(page: Page, name: string): Locator {
  return page.locator('[data-test^="folder-select-"]').filter({ hasText: name })
}

/**
 * 根容器下的直系笔记节点。
 *
 * `has` 会匹配任意后代，因此必须排除 `data-node-type="folder"` 的节点：
 * 文件夹节点内部嵌套着子容器，否则会把已移入文件夹的笔记也算进来。
 */
function rootNodes(page: Page): Locator {
  return page.locator(`${NOTES_TREE_ROOT} > .notes-tree-node[data-node-type="note"]`)
}

/** 新建唯一命名的根级文件夹，返回后端真实主键（用于拼装子容器与菜单选择器）。 */
async function createFolder(page: Page, name: string): Promise<number> {
  await page.locator(FOLDER_CREATE).click()
  const draftInput = page.locator(FOLDER_DRAFT_TITLE)
  await expect(draftInput).toBeVisible()
  await draftInput.fill(name)

  const createResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/folders/',
  )
  await draftInput.press('Enter')
  expect((await createResponse).ok()).toBe(true)

  await expect(page.getByText('文件夹已创建。', { exact: true })).toBeVisible()
  const select = folderSelect(page, name)
  await expect(select).toBeVisible()
  // 等草稿行收起，避免它拦截随后对侧栏按钮的点击。
  await expect(page.locator(FOLDER_DRAFT_TITLE)).toHaveCount(0)

  const testId = (await select.getAttribute('data-test')) ?? ''
  const id = Number(testId.replace('folder-select-', ''))
  expect(Number.isInteger(id) && id > 0).toBe(true)
  return id
}

/**
 * 用真实鼠标 + 合成 HTML5 拖拽事件把笔记拖入目标容器。
 *
 * 项目里的 Sortable 走原生 HTML5 拖拽（未开启 forceFallback），而 Playwright 的
 * `dragTo` 会拦截拖拽、Sortable 因此收不到 dragstart，纯鼠标序列也不会产生原生
 * 拖拽。这里先按住拖拽手柄让 Sortable 准备拖动项，再按原生顺序派发
 * dragstart → dragover → drop。
 */
async function dragNoteInto(page: Page, title: string, container: Locator): Promise<void> {
  const node = page.locator('.notes-tree-node').filter({ has: noteListItem(page, title) })
  const handle = node.locator('.notes-tree-drag-handle')
  await expect(handle).toHaveCount(1)

  const source = await handle.boundingBox()
  const target = await container.boundingBox()
  expect(source).not.toBeNull()
  expect(target).not.toBeNull()
  if (source === null || target === null) {
    return
  }

  const targetTestId = await container.getAttribute('data-test')
  expect(targetTestId).not.toBeNull()
  if (targetTestId === null) {
    return
  }

  const startX = source.x + source.width / 2
  const startY = source.y + source.height / 2
  const endX = target.x + target.width / 2
  const endY = target.y + target.height / 2

  await page.mouse.move(startX, startY)
  await page.mouse.down()
  // 等 Sortable 完成 _onTapStart 的拖拽准备，再派发原生拖拽事件。
  await page.waitForTimeout(150)
  try {
    const outcome = await page.evaluate(
      async ({ noteTitle, listTestId, fromX, fromY, toX, toY }) => {
        const sleep = async (ms: number): Promise<void> =>
          new Promise((resolve) => setTimeout(resolve, ms))
        const item = [
          ...document.querySelectorAll<HTMLElement>('[data-test^="note-select-"]'),
        ].find((element) => element.textContent.includes(noteTitle))
        const node = item?.closest<HTMLElement>('.notes-tree-node') ?? null
        const list = document.querySelector<HTMLElement>(`[data-test="${listTestId}"]`)
        if (item === undefined) {
          return 'no-item'
        }
        if (node === null) {
          return 'no-node'
        }
        if (list === null) {
          return 'no-list'
        }
        const base = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }
        node.dispatchEvent(new DragEvent('dragstart', { ...base, clientX: fromX, clientY: fromY }))
        // Sortable 在下一帧才把拖动项标记为激活，等待后再派发 dragover。
        await sleep(150)
        for (let step = 1; step <= 4; step += 1) {
          list.dispatchEvent(
            new DragEvent('dragover', { ...base, clientX: toX, clientY: toY + step }),
          )
          await sleep(30)
        }
        list.dispatchEvent(new DragEvent('drop', { ...base, clientX: toX, clientY: toY }))
        await sleep(150)
        return 'dispatched'
      },
      {
        noteTitle: title,
        listTestId: targetTestId,
        fromX: startX,
        fromY: startY,
        toX: endX,
        toY: endY,
      },
    )
    expect(outcome).toBe('dispatched')
  } finally {
    await page.mouse.up()
  }
}

/** 刷新页面并等到笔记列表真正加载完成，避免拿未渲染的树判断数据是否存在。 */
async function reloadNotes(page: Page): Promise<void> {
  const listResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/notes/',
  )
  await page.reload()
  expect((await listResponse).ok()).toBe(true)
  await expect(page.locator(NOTES_TREE_ROOT)).toBeVisible()
}

/** 清理阶段删除笔记：先确认它确实存在于树中，避免断言失败后二次抛错掩盖原始错误。 */
async function deleteNoteIfPresent(page: Page, title: string): Promise<void> {
  if ((await noteListItem(page, title).count()) === 0) {
    return
  }
  await noteListItem(page, title).first().click()
  await expect(page.locator(NOTE_BREADCRUMB)).toBeVisible()
  await deleteActiveNote(page, title)
}

/** 清理阶段删除文件夹：走更多菜单 → 删除项 → 确认按钮的真实流程。 */
async function deleteFolderIfPresent(page: Page, name: string): Promise<void> {
  const select = folderSelect(page, name)
  if ((await select.count()) === 0) {
    return
  }
  const node = page.locator('.notes-tree-node').filter({ has: select.first() })
  await node.locator('[data-test^="folder-actions-"]').first().click()

  const deleteItem = page.locator('[data-test^="folder-menu-delete-"]:visible').first()
  await expect(deleteItem).toBeVisible()
  await deleteItem.click()

  const confirm = page.locator('[data-test="folder-delete-confirm"]')
  await expect(confirm).toBeVisible()
  const deleteResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      /^\/api\/folders\/\d+\/$/.test(new URL(response.url()).pathname),
  )
  await confirm.click()
  expect((await deleteResponse).ok()).toBe(true)

  await expect(page.getByText('文件夹已删除，原有内容已保留。', { exact: true })).toBeVisible()
  await expect(folderSelect(page, name)).toHaveCount(0)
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
 * 默认的 `pnpm run e2e` 会拉起 Prism 静态 mock，无法支持真实增删改查，因此这里
 * 默认跳过；需在连接真实后端的 dev server 上运行时显式设置 `E2E_REAL_BACKEND=1`。
 */
const REAL_BACKEND = process.env['E2E_REAL_BACKEND'] === '1'
test.skip(!REAL_BACKEND, '笔记真实后端冒烟需要设置 E2E_REAL_BACKEND=1')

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

    await saveNoteChanges(page, title)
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

  test('把根目录笔记拖入文件夹后刷新仍在文件夹内', async ({ page }) => {
    await loginAndOpenNotes(page)
    const folderName = uniqueTitle('文件夹')
    const noteTitle = uniqueTitle('拖拽')

    try {
      const folderId = await createFolder(page, folderName)
      const container = page.locator(`[data-test="notes-tree-folder-${String(folderId)}"]`)
      await expect(container).toBeVisible()

      await createNote(page, noteTitle, '拖入文件夹的笔记')
      // 新建后属于根目录：根容器的直系节点里能找到这篇笔记。
      await expect(rootNodes(page).filter({ has: noteListItem(page, noteTitle) })).toHaveCount(1)

      const moveResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          /^\/api\/notes\/\d+\/move\/$/.test(new URL(response.url()).pathname),
      )
      await dragNoteInto(page, noteTitle, container)
      const response = await moveResponse
      expect(response.ok()).toBe(true)
      const body: unknown = response.request().postDataJSON()
      expect(body).toMatchObject({ folder_id: folderId })

      await expect(page.getByText('位置与顺序已保存。', { exact: true })).toBeVisible()
      // 落点校验：笔记已离开根容器的直系节点，且嵌套在该文件夹的子容器中。
      await expect(container.filter({ has: noteListItem(page, noteTitle) })).toHaveCount(1)
      await expect(rootNodes(page).filter({ has: noteListItem(page, noteTitle) })).toHaveCount(0)

      // 刷新后重新拉取列表，位置仍在文件夹内说明已持久化到后端。
      await page.reload()
      const reloaded = page.locator(`[data-test="notes-tree-folder-${String(folderId)}"]`)
      await expect(reloaded.filter({ has: noteListItem(page, noteTitle) })).toHaveCount(1)
      await expect(rootNodes(page).filter({ has: noteListItem(page, noteTitle) })).toHaveCount(0)
    } finally {
      // 断言失败时也尽量还原真实数据库：先刷新拿到服务端状态，再依次删除笔记与文件夹。
      if (!page.isClosed()) {
        await reloadNotes(page)
        await deleteNoteIfPresent(page, noteTitle).catch(() => undefined)
        await deleteFolderIfPresent(page, folderName).catch(() => undefined)
      }
    }
  })

  test('互链点击跳转目标、反向链接计数与图谱节点可达', async ({ page }) => {
    await loginAndOpenNotes(page)
    const titleA = uniqueTitle('互链A')
    const titleB = uniqueTitle('互链B')

    try {
      // 先建被引用的 B，再建 A 引用 B 的标题。
      await createNote(page, titleB, '被引用的笔记正文')
      const editor = await startCreate(page, titleA)
      await editor.click()
      await editor.pressSequentially(`参考 [[${titleB}]]`)
      await saveNoteChanges(page, titleA)

      // 重新打开 A 切到预览，点击互链跳转到 B（URL 出现 ?note=）。
      await reopenNote(page, titleA)
      await page.locator('[data-test="note-view-preview"]').click()
      await expect(page.locator('a.note-wikilink').first()).toBeVisible()
      await page.locator('a.note-wikilink').first().click()
      await expect(page).toHaveURL(/\/notes\?note=\d+$/)

      // B 的文档头出现「反向链接 1」入口。
      await expect(page.locator('[data-test="note-backlinks"]')).toBeVisible()
      await expect(page.locator('[data-test="note-backlinks"]')).toContainText('反向链接 1')

      // 图谱页展示画布与键盘可达清单，从清单点击反向链接跳转笔记页深链。
      await page.locator('[data-test="note-graph-open"]').click()
      await expect(page).toHaveURL(/\/notes\/graph\?note=\d+$/)
      await expect(page.locator('[data-test="notes-graph-canvas"]')).toBeVisible()
      const bypassTarget = page
        .locator('[data-test^="graph-bypass-"]')
        .filter({ hasText: titleA })
        .first()
      await expect(bypassTarget).toBeVisible()
      await bypassTarget.click()
      await expect(page).toHaveURL(/\/notes\?note=\d+$/)
    } finally {
      if (!page.isClosed()) {
        await reloadNotes(page)
        await deleteNoteIfPresent(page, titleA).catch(() => undefined)
        await deleteNoteIfPresent(page, titleB).catch(() => undefined)
      }
    }
  })
})
