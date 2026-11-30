import { expect, type Page } from '@playwright/test'

/**
 * E2E 公共辅助。
 *
 * mock 模式下 Prism 对 `/api/auth/refresh/` 只定义了 200 响应，路由守卫据此认为会话已恢复；
 * 需要「未登录」初态的用例通过 `mockUnauthenticated` 把该请求改为 401。
 */

/** 桌面视口：覆盖 Vuetify 的 mdAndUp 断点，侧边导航与顶栏快捷新建才会渲染。 */
export const DESKTOP_VIEWPORT = { width: 1280, height: 900 } as const

/** 移动视口：覆盖 Vuetify 的 smAndDown 断点，底部导航与全屏对话框才会渲染。 */
export const MOBILE_VIEWPORT = { width: 390, height: 844 } as const

/** 本地日期键（YYYY-MM-DD），与前端 `localDayKey` 的本地时区口径一致。 */
export function localDayKey(date: Date = new Date()): string {
  const year = String(date.getFullYear())
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 把 Refresh 请求改成 401，构造「未登录」初态。 */
export async function mockUnauthenticated(page: Page): Promise<void> {
  await page.route('**/api/auth/refresh/', async (route) => {
    await route.fulfill({ status: 401, body: '{}' })
  })
}

/** 便签抽屉根节点：关闭时仍存在于 DOM（inert），开关状态由 `--active` 类体现。 */
export const STICKY_NOTE_DRAWER = '.global-sticky-note-drawer'

/** 通过顶栏便签图标打开全局便签抽屉，并等待抽屉完成入场。 */
export async function openStickyNoteDrawer(page: Page): Promise<void> {
  await page.locator('[data-test="app-header-sticky-notes"]').click()
  await expect(page.locator(STICKY_NOTE_DRAWER)).toHaveClass(/v-navigation-drawer--active/)
}

/**
 * 顶层待办夹具。
 *
 * Prism 生成的示例待办 `parent_id` 恒为 0，前端会把它当作子任务，看板与列表都不渲染；
 * 需要验证卡片与编辑面板的用例用本夹具覆盖待办分页接口，其余请求仍走 mock。
 */
const TOP_LEVEL_TODO = {
  id: 1,
  title: '整理书架',
  description: '把书按主题重新排序',
  status: 'pending',
  priority: 'medium',
  due_at: null,
  starts_at: null,
  rrule: '',
  position: 0,
  parent_id: null,
  source_sticky_note_id: null,
  tags: [],
  tag_ids: [],
  completed_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
} as const

/** 覆盖待办分页接口，返回一条真实顶层待办（不改变其他接口）。 */
export async function mockTopLevelTodo(page: Page): Promise<void> {
  await page.route(/\/api\/todos\/\?/, async (route) => {
    const url = new URL(route.request().url())
    const status = url.searchParams.get('status') ?? TOP_LEVEL_TODO.status
    const results = status === TOP_LEVEL_TODO.status ? [TOP_LEVEL_TODO] : []
    await route.fulfill({
      json: { count: results.length, next: null, previous: null, results },
    })
  })
}
