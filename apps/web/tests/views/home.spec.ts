import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import type { DashboardResponse } from '@/api/dashboard'
import { ApiError } from '@/api/errors'
import DashboardHeader from '@/components/dashboard/DashboardHeader.vue'
import MiniCalendar from '@/components/dashboard/MiniCalendar.vue'
import TodayEventTimeline from '@/components/dashboard/TodayEventTimeline.vue'
import TodayTodoPanel from '@/components/dashboard/TodayTodoPanel.vue'
import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useDashboardStore } from '@/stores/dashboard'
import { useUiStore } from '@/stores/ui'
import HomeView from '@/views/HomeView.vue'

import { dashboardFixture } from '../fixtures/dashboard'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('聚合与搜索')
  void allure.feature('views/HomeView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  fetchDashboard: vi.fn(),
  updateTodo: vi.fn(),
  smAndDown: false,
}))

vi.mock('@/api/dashboard', () => ({ fetchDashboard: mocks.fetchDashboard }))
vi.mock('@/api/todos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/todos')>()
  return { ...actual, update: mocks.updateTodo }
})
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({ smAndDown: mocks.smAndDown, mdAndUp: !mocks.smAndDown }),
  }
})

const page = { template: '<div />' }

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function testRouter(): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: HomeView },
      { path: '/todos', component: page },
      { path: '/calendar', component: page },
    ],
  })
  await router.push('/')
  await router.isReady()
  return router
}

async function mountHome(pinia: Pinia): Promise<ReturnType<typeof mount>> {
  const router = await testRouter()
  const wrapper = mount(HomeView, {
    global: {
      plugins: [pinia, router],
      stubs: { GlobalSearchDialog: true, GlobalQuickAdd: true },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T08:00:00Z'))
  localStorage.clear()
  mocks.smAndDown = false
  mocks.fetchDashboard.mockReset().mockResolvedValue(dashboardFixture())
  mocks.updateTodo.mockReset()
  useSnackbarState().dismiss()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('HomeView', () => {
  it('勾选今日待办只更新领域实体，并按当前月份静默刷新月历标记', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const response = dashboardFixture()
    const todo = at(response.today_todos, 0)
    const completed = { ...todo, status: 'done' as const }
    const refreshed = {
      ...response,
      mini_calendar: [
        { date: '2026-11-28', has_events: true, has_due_todos: false, has_completed_todos: true },
      ],
    }
    mocks.fetchDashboard.mockResolvedValueOnce(response).mockResolvedValue(refreshed)
    mocks.updateTodo.mockResolvedValue(completed)
    const wrapper = await mountHome(pinia)
    const dashboard = useDashboardStore()
    const todoIds = [...dashboard.todayTodoIds]
    const eventIds = [...dashboard.todayEventIds]

    wrapper.findComponent(TodayTodoPanel).vm.$emit('toggle', todo, true)
    await flushPromises()

    expect(mocks.updateTodo).toHaveBeenCalledTimes(1)
    expect(mocks.updateTodo).toHaveBeenCalledWith(todo.id, { status: 'done' })
    expect(mocks.fetchDashboard).toHaveBeenNthCalledWith(2, {
      date: '2026-11-01',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    expect(dashboard.miniCalendarDays).toEqual(refreshed.mini_calendar)
    expect(dashboard.miniCalendarMonth).toBe('2026-11')
    expect(dashboard.todayTodoIds).toEqual(todoIds)
    expect(dashboard.todayEventIds).toEqual(eventIds)

    mocks.updateTodo.mockResolvedValue({ ...todo, status: 'pending' })
    wrapper.findComponent(TodayTodoPanel).vm.$emit('toggle', todo, false)
    await flushPromises()
    expect(mocks.updateTodo).toHaveBeenLastCalledWith(todo.id, { status: 'pending' })
    expect(mocks.fetchDashboard).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('月历标记刷新失败只提示错误，不回滚已成功的待办勾选', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const response = dashboardFixture()
    const todo = at(response.today_todos, 0)
    mocks.fetchDashboard.mockResolvedValueOnce(response)
    mocks.updateTodo.mockResolvedValue({ ...todo, status: 'done' as const })
    const wrapper = await mountHome(pinia)
    const dashboard = useDashboardStore()
    const previousDays = dashboard.miniCalendarDays
    mocks.fetchDashboard.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '月历刷新失败', null),
    )

    wrapper.findComponent(TodayTodoPanel).vm.$emit('toggle', todo, true)
    await flushPromises()

    expect(dashboard.miniCalendarDays).toBe(previousDays)
    expect(useSnackbarState().state.message).toContain('月历标记刷新失败')
    expect(useSnackbarState().state.tone).toBe('error')
    wrapper.unmount()
  })

  it('迷你月历翻页仅切换显示月份，不改变首页聚焦日期与今日面板', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const initialResponse = dashboardFixture()
    mocks.fetchDashboard.mockResolvedValue(initialResponse)
    const wrapper = await mountHome(pinia)
    const dashboard = useDashboardStore()
    const focusedDate = dashboard.date
    const todoIds = [...dashboard.todayTodoIds]
    const eventIds = [...dashboard.todayEventIds]
    const noteIds = [...dashboard.recentStickyNoteIds]
    const response = {
      ...dashboardFixture(),
      date: '2026-12-01',
      today_todos: [],
      today_events: [],
      recent_sticky_notes: [],
      mini_calendar: [
        { date: '2026-12-01', has_events: true, has_due_todos: false, has_completed_todos: false },
      ],
    }
    mocks.fetchDashboard.mockResolvedValue(response)

    wrapper.findComponent(MiniCalendar).vm.$emit('changeMonth', '2026-12')
    await flushPromises()

    expect(mocks.fetchDashboard).toHaveBeenNthCalledWith(2, {
      date: '2026-12-01',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    expect(dashboard.miniCalendarMonth).toBe('2026-12')
    expect(dashboard.date).toBe(focusedDate)
    expect(dashboard.todayTodoIds).toEqual(todoIds)
    expect(dashboard.todayEventIds).toEqual(eventIds)
    expect(dashboard.recentStickyNoteIds).toEqual(noteIds)
    expect(wrapper.findComponent(TodayTodoPanel).props('todos')).toEqual(
      initialResponse.today_todos,
    )
    expect(wrapper.findComponent(TodayEventTimeline).props('events')).toEqual(
      initialResponse.today_events,
    )
    expect(wrapper.findComponent(MiniCalendar).props('month')).toBe('2026-12')
    expect(wrapper.findComponent(MiniCalendar).props('selectedDate')).toBe(focusedDate)
    wrapper.unmount()
  })

  it('点击迷你月历日期仍跳转日历日视图', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountHome(pinia)

    wrapper.findComponent(MiniCalendar).vm.$emit('selectDate', '2026-12-01')
    await flushPromises()

    expect(wrapper.vm.$route.path).toBe('/calendar')
    expect(wrapper.vm.$route.query).toMatchObject({ date: '2026-12-01', view: 'day' })
    wrapper.unmount()
  })

  it('今日面板的查看全部分别跳转待办与日历页面', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountHome(pinia)

    wrapper.findComponent(TodayTodoPanel).vm.$emit('viewAll')
    await flushPromises()
    expect(wrapper.vm.$route.path).toBe('/todos')

    wrapper.findComponent(TodayEventTimeline).vm.$emit('viewAll')
    await flushPromises()
    expect(wrapper.vm.$route.path).toBe('/calendar')
    wrapper.unmount()
  })

  it('头部搜索事件打开全局搜索对话框', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountHome(pinia)
    const dialog = wrapper.findComponent(GlobalSearchDialog)
    expect(dialog.props('modelValue')).toBe(false)

    wrapper.findComponent(DashboardHeader).vm.$emit('search')
    await nextTick()
    expect(dialog.props('modelValue')).toBe(true)

    dialog.vm.$emit('update:modelValue', false)
    await nextTick()
    expect(dialog.props('modelValue')).toBe(false)
    wrapper.unmount()
  })

  it('迷你月历翻页失败保留旧月份并提示错误', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountHome(pinia)
    mocks.fetchDashboard.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '月历加载失败', null),
    )

    wrapper.findComponent(MiniCalendar).vm.$emit('changeMonth', '2026-12')
    await flushPromises()

    expect(useSnackbarState().state.message).toContain('月历加载失败')
    expect(wrapper.findComponent(MiniCalendar).props('month')).toBe('2026-11')
    wrapper.unmount()
  })

  it('首次聚合失败只显示错误态，原地重试成功后再呈现面板', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    mocks.fetchDashboard.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '首页加载失败，请重试。', null),
    )
    const wrapper = await mountHome(pinia)

    expect(wrapper.findComponent(AppErrorState).text()).toContain('首页加载失败')
    expect(wrapper.findAllComponents(AppEmptyState)).toHaveLength(0)
    expect(wrapper.find('.home-dashboard-grid').exists()).toBe(false)
    await wrapper.findComponent(AppErrorState).find('.v-btn').trigger('click')
    await flushPromises()
    expect(mocks.fetchDashboard).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(AppErrorState).exists()).toBe(false)
    expect(wrapper.find('.home-dashboard-grid').exists()).toBe(true)
    expect(useDashboardStore().todayTodoIds).not.toEqual([])
    wrapper.unmount()
  })

  it('后台刷新保留旧面板并显示轻量进度，失败可原地重试', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const initial = dashboardFixture()
    mocks.fetchDashboard.mockResolvedValue(initial)
    const wrapper = await mountHome(pinia)
    const store = useDashboardStore()
    const request = deferred<DashboardResponse>()
    mocks.fetchDashboard.mockReturnValueOnce(request.promise)

    const refreshing = store.fetchDashboard().catch(() => undefined)
    await nextTick()
    expect(wrapper.find('[data-test="dashboard-refreshing"]').exists()).toBe(true)
    expect(wrapper.findComponent(TodayTodoPanel).props('todos')).toEqual(initial.today_todos)

    request.reject(new ApiError('network', 'apiErrors.network', '刷新失败', null))
    await refreshing
    await flushPromises()
    expect(wrapper.find('[data-test="dashboard-refreshing"]').exists()).toBe(false)
    expect(wrapper.findComponent(TodayTodoPanel).props('todos')).toEqual(initial.today_todos)
    expect(wrapper.findComponent(AppErrorState).exists()).toBe(false)
    expect(wrapper.text()).toContain('刷新失败')

    const retry = wrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('刷新失败')
    expect(wrapper.findComponent(TodayTodoPanel).exists()).toBe(true)
    wrapper.unmount()
  })

  it('今日待办保存失败恢复勾选状态并提示', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const response = dashboardFixture()
    const todo = at(response.today_todos, 0)
    mocks.fetchDashboard.mockResolvedValue(response)
    mocks.updateTodo.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '保存失败', null),
    )
    const wrapper = await mountHome(pinia)

    wrapper.findComponent(TodayTodoPanel).vm.$emit('toggle', todo, true)
    await flushPromises()

    expect(useDashboardStore().todayTodos.find((item) => item.id === todo.id)?.status).toBe(
      todo.status,
    )
    expect(useSnackbarState().state.message).toContain('保存失败')
    wrapper.unmount()
  })

  it('首页快捷新建便签打开抽屉，待办仍走原路由', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountHome(pinia)
    const uiStore = useUiStore()
    const header = wrapper.findComponent(DashboardHeader)

    header.vm.$emit('quickAdd', 'sticky-note')
    await nextTick()
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    expect(uiStore.stickyNoteIntent).toEqual({ focusQuickAdd: true })

    header.vm.$emit('quickAdd', 'todo')
    await flushPromises()
    expect(wrapper.vm.$route.path).toBe('/todos')
    expect(wrapper.vm.$route.query['create']).toBe('1')
    wrapper.unmount()
  })

  it('移除首页便签面板，移动单列顺序为待办、日程、月历、扩展坞', async () => {
    mocks.smAndDown = true
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountHome(pinia)
    const panelOrder = wrapper
      .find('.home-dashboard-grid')
      .findAll('[data-test^="home-panel-"]')
      .map((panel) => panel.attributes('data-test'))

    expect(panelOrder).toEqual([
      'home-panel-todos',
      'home-panel-events',
      'home-panel-calendar',
      'home-panel-dock',
    ])
    expect(wrapper.text()).not.toContain('快捷便签墙')
    expect(wrapper.findAllComponents(AppEmptyState)).toHaveLength(0)
    wrapper.unmount()
  })
})
