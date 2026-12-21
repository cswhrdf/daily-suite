import { expect, type Page, test } from '@playwright/test'
import { epic, feature, label, layer, severity } from 'allure-js-commons'

import { DESKTOP_VIEWPORT } from './support'

const ME = { id: 1, username: 'alice' } as const
const BOB = { id: 2, username: 'bob' } as const

const SHARED_DIRECT = {
  id: 11,
  title: '公开分享笔记',
  content_text: '共享摘要',
  author: { id: 2, username: 'bob' },
  updated_at: '2026-12-19T08:00:00Z',
  is_public: true,
} as const

const SHARED_INHERITED = {
  id: 12,
  title: '文件夹继承公开',
  content_text: '来自公开文件夹',
  author: { id: 1, username: 'alice' },
  updated_at: '2026-12-19T09:00:00Z',
  is_public: true,
} as const

const SHARED_DETAIL = {
  ...SHARED_DIRECT,
  content_text: '共享摘要 正文',
  content_md: '# 共享正文\n\n来自公开分享。',
  resolved_plugins: { mermaid: false, math_katex: false, html_style: false },
} as const

const OWN_NOTE = {
  id: 1,
  folder_id: null,
  title: '我的笔记',
  content_md: '# 内容',
  content_text: '内容',
  position: 0,
  is_public: false,
  version: 0,
  created_at: '2026-12-19T08:00:00Z',
  updated_at: '2026-12-19T08:00:00Z',
} as const

const OWN_NOTE_DETAIL = {
  ...OWN_NOTE,
  resolved_plugins: { mermaid: false, math_katex: false, html_style: false },
} as const

const OWN_FOLDER = {
  id: 1,
  parent_id: null,
  name: '工作',
  position: 0,
  is_public: false,
  created_at: '2026-12-19T08:00:00Z',
  updated_at: '2026-12-19T08:00:00Z',
} as const

async function mockMe(page: Page, user: { id: number; username: string } = ME): Promise<void> {
  await page.route(/\/api\/auth\/me\/$/, async (route) => {
    await route.fulfill({ json: user })
  })
}

async function mockSharedApi(page: Page): Promise<{ copied: () => boolean }> {
  let copied = false
  await page.route(/\/api\/notes\/shared\//, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const pathname = url.pathname
    if (request.method() === 'GET' && pathname === '/api/notes/shared/') {
      await route.fulfill({
        json: {
          count: 2,
          next: null,
          previous: null,
          results: [SHARED_DIRECT, SHARED_INHERITED],
        },
      })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/notes/shared/11/') {
      await route.fulfill({ json: SHARED_DETAIL })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/notes/shared/12/') {
      await route.fulfill({
        json: {
          ...SHARED_INHERITED,
          content_md: '# 继承公开\n\n来自公开文件夹。',
          resolved_plugins: { mermaid: false, math_katex: false, html_style: false },
        },
      })
      return
    }
    if (request.method() === 'POST' && pathname === '/api/notes/shared/11/copy/') {
      copied = true
      await route.fulfill({
        status: 201,
        json: {
          ...OWN_NOTE,
          id: 99,
          folder_id: null,
          title: '公开分享笔记 副本',
          is_public: false,
          position: 0,
        },
      })
      return
    }
    await route.continue()
  })
  return { copied: () => copied }
}

async function mockOwnNotesApi(page: Page): Promise<void> {
  await page.route(/\/api\/folders\//, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/folders/') {
      await route.fulfill({
        json: { count: 1, next: null, previous: null, results: [OWN_FOLDER] },
      })
      return
    }
    if (request.method() === 'PATCH' && url.pathname === '/api/folders/1/') {
      const payload = request.postDataJSON() as { is_public?: boolean }
      await route.fulfill({ json: { ...OWN_FOLDER, ...payload } })
      return
    }
    await route.continue()
  })
  await page.route(/\/api\/notes\//, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/notes/') {
      await route.fulfill({
        json: { count: 1, next: null, previous: null, results: [OWN_NOTE] },
      })
      return
    }
    if (request.method() === 'GET' && url.pathname === '/api/notes/1/') {
      await route.fulfill({ json: OWN_NOTE_DETAIL })
      return
    }
    if (request.method() === 'PATCH' && url.pathname === '/api/notes/1/') {
      const payload = request.postDataJSON() as { is_public?: boolean }
      await route.fulfill({ json: { ...OWN_NOTE_DETAIL, ...payload } })
      return
    }
    await route.continue()
  })
}

test.beforeEach(async ({ browserName }) => {
  await epic('笔记')
  await feature('e2e/notes-sharing')
  await layer('e2e')
  await severity('normal')
  await label('browser', browserName)
})

test.describe('笔记公开分享', () => {
  test.use({ viewport: DESKTOP_VIEWPORT })

  test('从导航进入共享列表，浏览公开与文件夹继承公开笔记，查看详情并复制', async ({ page }) => {
    test.setTimeout(120_000)
    await mockMe(page)
    const shared = await mockSharedApi(page)
    await page.goto('/notes/shared')
    await page.waitForSelector('[data-test="shared-note-11"]', { timeout: 60_000 })

    await expect(page).toHaveURL(/\/notes\/shared$/)
    await expect(
      page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '共享笔记' }),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: '共享笔记', exact: true })).toBeVisible()
    await expect(page.locator('[data-test="shared-note-11"]')).toContainText('公开分享笔记')
    await expect(page.locator('[data-test="shared-note-11"]')).toContainText('bob')
    await expect(page.locator('[data-test="shared-note-12"]')).toContainText('文件夹继承公开')
    await expect(page.locator('[data-test="shared-note-12"]')).toContainText('我的')

    await page.locator('[data-test="shared-note-11"]').click()
    await expect(page).toHaveURL(/\/notes\/shared\/11$/)
    await expect(page.locator('[data-test="shared-detail-title"]')).toHaveText('公开分享笔记')
    await expect(page.locator('[data-test="shared-detail-readonly"]')).toContainText('只读')
    await expect(page.locator('[data-test="shared-detail-author"]')).toContainText('bob')
    await expect(page.locator('[data-test="note-preview"]')).toContainText('共享正文')

    const copyResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/notes/shared/11/copy/',
    )
    await page.locator('[data-test="shared-detail-copy"]').click()
    expect((await copyResponse).status()).toBe(201)
    expect(shared.copied()).toBe(true)
    await expect(page.locator('.v-snackbar')).toContainText('已复制为我的笔记“公开分享笔记 副本”')
    await page.locator('.v-snackbar').getByRole('button', { name: '打开', exact: true }).click()
    await expect(page).toHaveURL(/\/notes\?note=99$/)
  })

  test('B 查看 A 的公开正文时，[[@bob/标题]] 可按自己的笔记标题索引跳转', async ({ page }) => {
    test.setTimeout(120_000)
    const bobOwnPublic = {
      ...OWN_NOTE,
      id: 11,
      title: '公开分享笔记',
      content_md: '# bob 自己的公开笔记',
      content_text: 'bob 自己的公开笔记',
      is_public: true,
    }
    const bobOwnPublicDetail = {
      ...bobOwnPublic,
      resolved_plugins: { mermaid: false, math_katex: false, html_style: false },
    }
    const alicePublicDetail = {
      id: 13,
      title: '引用 bob 的笔记',
      content_text: '引用 bob 的笔记',
      author: { id: 1, username: 'alice' },
      updated_at: '2026-12-19T10:00:00Z',
      is_public: true,
      content_md: '# 引用\n\n请查看 [[@bob/公开分享笔记]] 的正文。',
      resolved_plugins: { mermaid: false, math_katex: false, html_style: false },
    }
    await mockMe(page, BOB)
    await page.route(/\/api\/notes\/shared\//, async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/notes/shared/index/') {
        await route.fulfill({
          json: [{ id: 13, title: '引用 bob 的笔记', username: 'alice' }],
        })
        return
      }
      if (request.method() === 'GET' && url.pathname === '/api/notes/shared/13/') {
        await route.fulfill({ json: alicePublicDetail })
        return
      }
      if (request.method() === 'GET' && url.pathname === '/api/notes/shared/11/') {
        await route.fulfill({ json: { ...bobOwnPublicDetail, author: BOB } })
        return
      }
      await route.fallback()
    })
    await page.route(/\/api\/notes\//, async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/notes/') {
        await route.fulfill({
          json: { count: 1, next: null, previous: null, results: [bobOwnPublic] },
        })
        return
      }
      if (request.method() === 'GET' && url.pathname === '/api/notes/11/') {
        await route.fulfill({ json: bobOwnPublicDetail })
        return
      }
      await route.fallback()
    })
    await page.route(/\/api\/folders\//, async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/folders/') {
        await route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
        return
      }
      await route.fallback()
    })

    await page.goto('/notes/shared/13')
    await page.waitForSelector('[data-test="shared-detail-title"]', { timeout: 60_000 })
    await expect(page.locator('[data-test="shared-detail-title"]')).toHaveText('引用 bob 的笔记')
    await expect(page.locator('[data-test="shared-detail-author"]')).toContainText('alice')

    const selfLink = page.locator('a.note-wikilink[data-note-id="11"]')
    await expect(selfLink).toHaveText('公开分享笔记')
    await expect(selfLink).toHaveAttribute('href', '/notes?note=11')
    await expect(selfLink).not.toHaveClass(/note-wikilink-remote/)

    await selfLink.click()
    await expect(page).toHaveURL(/\/notes\?note=11$/)
    await page.waitForSelector('[data-test="note-select-11"]', { timeout: 60_000 })
    await expect(page.locator('[data-test="note-select-11"]')).toContainText('公开分享笔记')
  })

  test('笔记头部与文件夹菜单可切换公开状态并回显，公开后可在共享列表浏览', async ({ page }) => {
    test.setTimeout(120_000)
    await mockMe(page)
    await mockOwnNotesApi(page)
    await mockSharedApi(page)
    await page.goto('/notes')
    await page.waitForSelector('[data-test="note-select-1"]', { timeout: 60_000 })

    await page.locator('[data-test="note-select-1"]').click()
    await expect(page.locator('[data-test="note-share-toggle"]')).toBeVisible()
    const notePatch = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        new URL(request.url()).pathname === '/api/notes/1/' &&
        (request.postDataJSON() as { is_public?: boolean }).is_public === true,
    )
    await page.getByRole('checkbox', { name: '切换笔记“我的笔记”的公开状态' }).click()
    await notePatch
    await expect(page.locator('[data-test="note-share-badge"]')).toContainText('已公开')

    await page.locator('[data-test="folder-select-1"]').click({ button: 'right' })
    const folderPatch = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        new URL(request.url()).pathname === '/api/folders/1/' &&
        (request.postDataJSON() as { is_public?: boolean }).is_public === true,
    )
    await page.locator('[data-test="folder-menu-share-1"]:visible').click()
    await folderPatch
    await expect(page.locator('.notes-tree-share-icon')).toBeVisible()

    await page.goto('/notes/shared')
    await page.waitForSelector('[data-test="shared-note-11"]', { timeout: 60_000 })
    await expect(page.locator('[data-test="shared-note-11"]')).toContainText('公开分享笔记')
    await expect(page.locator('[data-test="shared-note-12"]')).toContainText('文件夹继承公开')
    await page.locator('[data-test="shared-note-12"]').click()
    await expect(page.locator('[data-test="shared-detail-title"]')).toHaveText('文件夹继承公开')
  })
})
