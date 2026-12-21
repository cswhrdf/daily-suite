import { expect, type Page, type Route, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT } from './support'

const ME = { id: 1, username: 'alice' } as const
const NOTE_EDITOR = '[data-test="note-markdown-editor"]'
const NOTE_SAVE_STATUS = '[data-test="note-save-status"]'

interface NoteServerState {
  version: number
  content_md: string
}

interface PatchPayload {
  content_md?: string
  expected_version?: number
}

function noteSummary(state: NoteServerState): Record<string, unknown> {
  return {
    id: 1,
    folder_id: null,
    title: '自动保存测试',
    content_md: state.content_md,
    content_text: state.content_md,
    position: 0,
    is_public: false,
    version: state.version,
    created_at: '2026-12-20T08:00:00Z',
    updated_at: '2026-12-20T08:00:00Z',
  }
}

function noteDetail(state: NoteServerState): Record<string, unknown> {
  return {
    ...noteSummary(state),
    resolved_plugins: { math_katex: false, mermaid: false, html_style: false },
  }
}

async function mockBaseApis(page: Page): Promise<void> {
  await page.route(/\/api\/auth\/me\/$/, async (route) => {
    await route.fulfill({ json: ME })
  })
  await page.route(/\/api\/folders\//, async (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() === 'GET' && url.pathname === '/api/folders/') {
      await route.fulfill({
        json: { count: 0, next: null, previous: null, results: [] },
      })
      return
    }
    await route.fallback()
  })
}

async function mockNoteApis(
  page: Page,
  state: NoteServerState,
  onPatch: (route: Route, payload: PatchPayload) => Promise<void>,
): Promise<void> {
  await page.route(/\/api\/notes\//, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const pathname = url.pathname
    if (pathname === '/api/notes/shared/index/' || pathname === '/api/notes/shared/folders/') {
      await route.fulfill({ json: [] })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/notes/') {
      await route.fulfill({
        json: {
          count: 1,
          next: null,
          previous: null,
          results: [noteSummary(state)],
        },
      })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/notes/1/') {
      await route.fulfill({ json: noteDetail(state) })
      return
    }
    if (request.method() === 'PATCH' && pathname === '/api/notes/1/') {
      await onPatch(route, request.postDataJSON() as PatchPayload)
      return
    }
    await route.fallback()
  })
}

async function openFirstNote(page: Page): Promise<void> {
  await page.waitForSelector('[data-test="note-select-1"]', { timeout: 60_000 })
  await page.locator('[data-test="note-select-1"]').click()
  await expect(page.locator(NOTE_EDITOR)).toBeVisible()
}

test.beforeEach(async ({ browserName }) => {
  await epic('笔记')
  await feature('e2e/notes-autosave')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

test.describe('笔记正文自动保存', () => {
  test.use({ viewport: DESKTOP_VIEWPORT })

  test('编辑正文停顿后自动 PATCH，后续保存携带递增后的版本号', async ({ page }) => {
    test.setTimeout(120_000)
    await mockBaseApis(page)
    const state: NoteServerState = { version: 0, content_md: '初始正文' }
    const patches: PatchPayload[] = []
    await mockNoteApis(page, state, async (route, payload) => {
      patches.push(payload)
      state.version = (payload.expected_version ?? 0) + 1
      state.content_md = payload.content_md ?? ''
      await route.fulfill({ json: noteDetail(state) })
    })

    await page.goto('/notes')
    await openFirstNote(page)
    const editor = page.locator(NOTE_EDITOR)
    const firstPatch = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' && new URL(request.url()).pathname === '/api/notes/1/',
    )
    await editor.fill('自动保存正文')
    expect((await firstPatch).postDataJSON()).toEqual({
      content_md: '自动保存正文',
      expected_version: 0,
    })
    await expect(page.locator(NOTE_SAVE_STATUS)).toHaveAttribute('data-state', 'saved')
    await expect(page.locator(NOTE_SAVE_STATUS)).toContainText('已保存')

    const secondPatch = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' && new URL(request.url()).pathname === '/api/notes/1/',
    )
    await editor.fill('第二次自动保存')
    expect((await secondPatch).postDataJSON()).toEqual({
      content_md: '第二次自动保存',
      expected_version: 1,
    })
    await expect(page.locator(NOTE_SAVE_STATUS)).toHaveAttribute('data-state', 'saved')
    expect(patches).toHaveLength(2)
  })

  test('自动保存失败后刷新页面可从本地草稿恢复正文并继续保存', async ({ page }) => {
    test.setTimeout(120_000)
    await mockBaseApis(page)
    const state: NoteServerState = { version: 0, content_md: '服务端基线' }
    let allowPatch = false
    const patches: PatchPayload[] = []
    await mockNoteApis(page, state, async (route, payload) => {
      if (!allowPatch) {
        await route.fulfill({ status: 503, json: { detail: '暂时不可用' } })
        return
      }
      if (payload.expected_version !== state.version) {
        await route.fulfill({
          status: 409,
          json: { detail: '冲突', current_version: state.version },
        })
        return
      }
      patches.push(payload)
      state.version += 1
      state.content_md = payload.content_md ?? ''
      await route.fulfill({ json: noteDetail(state) })
    })

    await page.goto('/notes')
    await openFirstNote(page)
    await page.locator(NOTE_EDITOR).fill('离线本地草稿')
    await expect(page.locator(NOTE_SAVE_STATUS)).toHaveAttribute('data-state', 'offline')

    await page.reload()
    await openFirstNote(page)
    const banner = page.locator('[data-test="note-draft-recovery-banner"]')
    await expect(banner).toBeVisible()
    allowPatch = true
    await page.locator('[data-test="note-draft-recovery-restore"]').click()
    await expect(page.locator(NOTE_EDITOR)).toContainText('离线本地草稿')
    await expect(page.locator(NOTE_SAVE_STATUS)).toHaveAttribute('data-state', 'saved')
    await expect(banner).toHaveCount(0)
    expect(patches).toEqual([{ content_md: '离线本地草稿', expected_version: 0 }])
  })

  test('409 冲突选择保留我的版本时以服务端当前版本覆盖', async ({ page }) => {
    test.setTimeout(120_000)
    await mockBaseApis(page)
    const state: NoteServerState = { version: 0, content_md: '初始正文' }
    const patches: PatchPayload[] = []
    let conflictSent = false
    await mockNoteApis(page, state, async (route, payload) => {
      patches.push(payload)
      if (!conflictSent) {
        conflictSent = true
        state.version = 1
        state.content_md = '其他窗口正文'
        await route.fulfill({
          status: 409,
          json: {
            detail: '笔记已在其他会话中被修改，请处理版本冲突。',
            current_version: 1,
          },
        })
        return
      }
      if (payload.expected_version !== state.version) {
        await route.fulfill({
          status: 409,
          json: { detail: '仍然冲突', current_version: state.version },
        })
        return
      }
      state.version += 1
      state.content_md = payload.content_md ?? ''
      await route.fulfill({ json: noteDetail(state) })
    })

    await page.goto('/notes')
    await openFirstNote(page)
    await page.locator(NOTE_EDITOR).fill('我的冲突正文')
    const dialog = page.locator('[data-test="note-conflict-dialog"]')
    await expect(dialog).toBeVisible()
    await page.locator('[data-test="note-conflict-keep-mine"]').click()
    await expect(page.locator(NOTE_SAVE_STATUS)).toHaveAttribute('data-state', 'saved')
    await expect(dialog).not.toBeVisible()
    await expect(page.locator(NOTE_EDITOR)).toContainText('我的冲突正文')
    expect(patches).toEqual([
      { content_md: '我的冲突正文', expected_version: 0 },
      { content_md: '我的冲突正文', expected_version: 1 },
    ])
  })

  test('409 冲突选择加载服务器版本时回填服务端正文', async ({ page }) => {
    test.setTimeout(120_000)
    await mockBaseApis(page)
    const state: NoteServerState = { version: 0, content_md: '初始正文' }
    let conflictSent = false
    await mockNoteApis(page, state, async (route, payload) => {
      if (!conflictSent) {
        conflictSent = true
        state.version = 1
        state.content_md = '服务器新正文'
        await route.fulfill({
          status: 409,
          json: {
            detail: '笔记已在其他会话中被修改，请处理版本冲突。',
            current_version: 1,
          },
        })
        return
      }
      state.version += 1
      state.content_md = payload.content_md ?? ''
      await route.fulfill({ json: noteDetail(state) })
    })

    await page.goto('/notes')
    await openFirstNote(page)
    await page.locator(NOTE_EDITOR).fill('本地冲突正文')
    const dialog = page.locator('[data-test="note-conflict-dialog"]')
    await expect(dialog).toBeVisible()
    await page.locator('[data-test="note-conflict-load-server"]').click()
    await expect(page.locator(NOTE_EDITOR)).toContainText('服务器新正文')
    await expect(page.locator(NOTE_SAVE_STATUS)).toHaveAttribute('data-state', 'saved')
    await expect(dialog).not.toBeVisible()
  })
})
