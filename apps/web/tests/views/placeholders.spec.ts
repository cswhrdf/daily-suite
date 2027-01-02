import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VAlert } from 'vuetify/components'

import { ApiError } from '@/api/errors'
import type { Event } from '@/api/events'
import type { Todo } from '@/api/todos'
import CalendarDayView from '@/components/calendar/CalendarDayView.vue'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarSidebar from '@/components/calendar/CalendarSidebar.vue'
import CalendarTodoDialog from '@/components/calendar/CalendarTodoDialog.vue'
import CalendarToolbar from '@/components/calendar/CalendarToolbar.vue'
import CalendarWeekView from '@/components/calendar/CalendarWeekView.vue'
import EventEditDialog from '@/components/calendar/EventEditDialog.vue'
import RescheduleConfirmDialog from '@/components/calendar/RescheduleConfirmDialog.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useEventsStore } from '@/stores/events'
import { useTodosStore } from '@/stores/todos'
import type { EventReschedulePayload } from '@/types/calendar'
import CalendarView from '@/views/CalendarView.vue'
import { toCalendarItems } from '@/utils/calendar'

import { eventAt } from '../fixtures/events'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('views/placeholders')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  fetchTodos: vi.fn(),
  updateTodo: vi.fn(),
  listTodos: vi.fn(),
  updateEvent: vi.fn(),
  createEvent: vi.fn(),
  removeEvent: vi.fn(),
  listTags: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  route: { query: {} },
}))
const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => mocks.route,
    useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  }
})

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  const { computed } = await import('vue')
  return {
    ...actual,
    useDisplay: () => ({
      smAndDown: computed(() => display.smAndDown),
      mdAndUp: computed(() => !display.smAndDown),
    }),
  }
})

vi.mock('@/api/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/events')>()
  return {
    ...actual,
    fetchRange: mocks.fetchEvents,
    update: mocks.updateEvent,
    create: mocks.createEvent,
    remove: mocks.removeEvent,
  }
})

vi.mock('@/api/todos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/todos')>()
  return {
    ...actual,
    fetchRange: mocks.fetchTodos,
    list: mocks.listTodos,
    update: mocks.updateTodo,
  }
})

vi.mock('@/api/tags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/tags')>()
  return { ...actual, list: mocks.listTags }
})

const stubs = {
  CalendarToolbar: { template: '<div data-test="calendar-toolbar" />' },
  CalendarMonthView: {
    props: ['date', 'items'],
    emits: ['create', 'drop', 'open'],
    template: '<div data-test="month-view" />',
  },
  CalendarWeekView: {
    props: ['date', 'items'],
    emits: ['create', 'drop', 'open'],
    template: '<div data-test="week-view" />',
  },
  CalendarDayView: {
    props: ['date', 'items'],
    emits: ['create', 'drop', 'open'],
    template: '<div data-test="day-view" />',
  },
  CalendarSidebar: {
    props: ['date', 'items', 'title'],
    emits: ['open'],
    template: '<div data-test="calendar-sidebar" />',
  },
  EventEditDialog: {
    props: ['event'],
    emits: ['remove', 'save', 'update:modelValue'],
    template: '<div data-test="event-editor" />',
  },
  RescheduleConfirmDialog: {
    props: ['modelValue', 'payload', 'pending'],
    emits: ['cancel', 'confirm', 'update:modelValue'],
    template: '<div data-test="reschedule-dialog" />',
  },
  CalendarTodoDialog: {
    props: ['modelValue', 'todo', 'pending', 'subtasks'],
    emits: ['openInTodos', 'toggleStatus', 'update:modelValue'],
    template: '<div data-test="calendar-todo-dialog" />',
  },
}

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

async function mountCalendar(): Promise<ReturnType<typeof mount>> {
  const wrapper = mount(CalendarView, { global: { stubs } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T12:00:00'))
  setActivePinia(createPinia())
  display.smAndDown = false
  mocks.route.query = { view: 'invalid', date: '2026-02-31' }
  mocks.fetchEvents.mockReset().mockResolvedValue([])
  mocks.fetchTodos.mockReset().mockResolvedValue([])
  mocks.updateTodo.mockReset()
  mocks.listTodos.mockReset().mockResolvedValue([])
  mocks.updateEvent.mockReset()
  mocks.createEvent.mockReset()
  mocks.removeEvent.mockReset()
  mocks.listTags.mockReset().mockResolvedValue([])
  useSnackbarState().dismiss()
  mocks.replace.mockReset()
  mocks.push.mockReset()
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('日历视图', () => {
  it('非法 query 在桌面回退月视图和今天，并并行请求日程与待办范围', async () => {
    const wrapper = await mountCalendar()
    expect(wrapper.findComponent(CalendarMonthView).props('date')).toBe('2026-11-28')
    expect(wrapper.findComponent(CalendarWeekView).exists()).toBe(false)
    expect(mocks.fetchEvents).toHaveBeenCalledTimes(1)
    expect(mocks.fetchTodos).toHaveBeenCalledTimes(2)
    expect(mocks.fetchTodos).toHaveBeenCalledWith(
      expect.objectContaining({ overdue: true, ordering: 'due_at' }),
    )
    expect(wrapper.text()).not.toContain('日历功能将在后续阶段提供')
    wrapper.unmount()
  })

  it('小屏没有手动偏好时非法 query 回退日视图', async () => {
    display.smAndDown = true
    const wrapper = await mountCalendar()
    expect(wrapper.findComponent(CalendarDayView).exists()).toBe(true)
    expect(wrapper.findComponent(CalendarMonthView).exists()).toBe(false)
    wrapper.unmount()
  })

  it('真空态可新建，筛选空态可清除标签且保留原事项', async () => {
    const empty = await mountCalendar()
    expect(empty.findComponent(AppEmptyState).props('title')).toBe('当前时间范围暂无事项')
    await empty.findComponent(AppEmptyState).find('.v-btn').trigger('click')
    await flushPromises()
    expect(empty.find('[data-test="event-editor"]').exists()).toBe(true)
    empty.unmount()

    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const filtered = await mountCalendar()
    const store = useEventsStore()
    store.filters.tag = 999
    await nextTick()
    expect(filtered.findComponent(AppEmptyState).props('title')).toBe('没有匹配标签的事项')
    await filtered.findComponent(AppEmptyState).find('.v-btn').trigger('click')
    await nextTick()
    expect(store.filters.tag).toBeNull()
    expect(filtered.findComponent(AppEmptyState).exists()).toBe(false)
    expect(filtered.findComponent(CalendarMonthView).props('items')).toHaveLength(1)
    filtered.unmount()
  })

  it('后台日程刷新失败保留范围内事项并可重试', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const wrapper = await mountCalendar()
    const store = useEventsStore()
    const query = mocks.fetchEvents.mock.calls[0]?.[0] as { start: string; end: string }
    mocks.fetchEvents.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '日历刷新失败', null),
    )

    await store.fetchRange(query.start, query.end).catch(() => undefined)
    await flushPromises()
    expect(wrapper.text()).toContain('日历刷新失败')
    expect(wrapper.findComponent(CalendarMonthView).props('items')).toHaveLength(1)

    const retry = wrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('日历刷新失败')
    expect(wrapper.findComponent(CalendarMonthView).props('items')).toHaveLength(1)
    wrapper.unmount()
  })

  it('改期确认后乐观更新并提供撤销，撤销提交完整原始快照', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    mocks.updateEvent.mockImplementation((id: number, patch: object) =>
      Promise.resolve({ ...event, ...patch, id }),
    )
    const wrapper = await mountCalendar()
    const item = toCalendarItems([event], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('drop', {
      item,
      startsAt: '2026-11-29T09:00:00.000Z',
      allDay: false,
    })
    await nextTick()
    const dialog = wrapper.findComponent(RescheduleConfirmDialog)
    const payload = dialog.props('payload') as EventReschedulePayload
    dialog.vm.$emit('confirm', payload)
    await flushPromises()

    expect(mocks.updateEvent).toHaveBeenCalledWith(event.id, {
      starts_at: payload.startsAt,
      ends_at: payload.endsAt,
      all_day: payload.allDay,
    })
    expect(useSnackbarState().state.actionLabel).toBe('撤销')
    expect(useEventsStore().byId(event.id)?.starts_at).toBe(payload.startsAt)

    useSnackbarState().runAction()
    await flushPromises()
    expect(mocks.updateEvent).toHaveBeenLastCalledWith(event.id, {
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      all_day: event.all_day,
    })
    expect(useEventsStore().byId(event.id)?.starts_at).toBe(event.starts_at)
    expect(useSnackbarState().state.message).toBe('已撤销日程改期。')
    wrapper.unmount()
  })

  it('改期与撤销失败均回滚实体并提示，确认对话框在改期失败时保留', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([event], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('drop', {
      item,
      startsAt: '2026-11-29T09:00:00.000Z',
      allDay: false,
    })
    await nextTick()
    const dialog = wrapper.findComponent(RescheduleConfirmDialog)
    const payload = dialog.props('payload') as EventReschedulePayload
    mocks.updateEvent.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '改期失败', null),
    )
    dialog.vm.$emit('confirm', payload)
    await flushPromises()

    expect(useEventsStore().byId(event.id)).toEqual(event)
    expect(dialog.props('modelValue')).toBe(true)
    expect(useSnackbarState().state.message).toContain('改期失败')

    mocks.updateEvent.mockResolvedValueOnce({ ...event, starts_at: payload.startsAt })
    dialog.vm.$emit('confirm', payload)
    await flushPromises()
    mocks.updateEvent.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '撤销失败', null),
    )
    useSnackbarState().runAction()
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('撤销失败')
    wrapper.unmount()
  })

  it('待办点击在日历内打开只读详情，不再直接跳转待办页', async () => {
    const todo = at(copyTodoFixtures(), 0)
    mocks.fetchTodos.mockResolvedValue([todo])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([], [todo], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await flushPromises()
    const dialog = wrapper.findComponent(CalendarTodoDialog)
    expect(dialog.exists()).toBe(true)
    expect((dialog.props('todo') as Todo).id).toBe(todo.id)
    expect(dialog.props('pending')).toBe(false)
    expect(mocks.push).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="event-editor"]').exists()).toBe(false)
    expect(wrapper.find('[data-test*="reschedule-todo"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('弹层内完成待办后原地刷新，失败回滚提示，提交中忽略重复点击', async () => {
    const todo = at(copyTodoFixtures(), 0)
    mocks.fetchTodos.mockResolvedValue([todo])
    mocks.updateTodo.mockImplementation((id: number, patch: Partial<Todo>) =>
      Promise.resolve({ ...todo, ...patch, id }),
    )
    const wrapper = await mountCalendar()
    const item = toCalendarItems([], [todo], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    wrapper.findComponent(CalendarTodoDialog).vm.$emit('toggleStatus', todo.id, 'done')
    await flushPromises()
    expect(mocks.updateTodo).toHaveBeenCalledWith(todo.id, { status: 'done' })
    expect(useTodosStore().byId(todo.id)?.status).toBe('done')
    expect(useSnackbarState().state.visible).toBe(false)

    mocks.updateTodo.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '完成失败', null),
    )
    wrapper.findComponent(CalendarTodoDialog).vm.$emit('toggleStatus', todo.id, 'pending')
    await flushPromises()
    expect(useTodosStore().byId(todo.id)?.status).toBe('done')
    expect(useSnackbarState().state.message).toContain('完成失败')

    const pendingUpdate = deferred<Todo>()
    mocks.updateTodo.mockReturnValueOnce(pendingUpdate.promise)
    const dialog = wrapper.findComponent(CalendarTodoDialog)
    dialog.vm.$emit('toggleStatus', todo.id, 'pending')
    await nextTick()
    expect(dialog.props('pending')).toBe(true)
    dialog.vm.$emit('toggleStatus', todo.id, 'pending')
    await nextTick()
    expect(mocks.updateTodo).toHaveBeenCalledTimes(3)
    pendingUpdate.resolve({ ...todo, status: 'pending' })
    await flushPromises()
    expect(dialog.props('pending')).toBe(false)
    wrapper.unmount()
  })

  it('在待办页打开会带上日历来源与视图参数并收起弹层', async () => {
    const todo = at(copyTodoFixtures(), 0)
    mocks.fetchTodos.mockResolvedValue([todo])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([], [todo], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    wrapper.findComponent(CalendarTodoDialog).vm.$emit('openInTodos', todo.id)
    await nextTick()
    expect(mocks.push).toHaveBeenCalledWith({
      path: '/todos',
      query: {
        todo: String(todo.id),
        from: 'calendar',
        calendar_view: 'month',
        calendar_date: '2026-11-28',
      },
    })
    expect(wrapper.findComponent(CalendarTodoDialog).exists()).toBe(false)
    wrapper.unmount()
  })

  it('关闭弹层后归还焦点，触发元素失效或不存在时跳过', async () => {
    const todo = at(copyTodoFixtures(), 0)
    mocks.fetchTodos.mockResolvedValue([todo])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([], [todo], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }

    const bodyFocus = vi.spyOn(document.body, 'focus')
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    wrapper.findComponent(CalendarTodoDialog).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(bodyFocus).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent(CalendarTodoDialog).exists()).toBe(false)
    bodyFocus.mockRestore()

    const detached = document.createElement('button')
    const detachedFocus = vi.spyOn(detached, 'focus')
    const activeElement = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(detached)
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    wrapper.findComponent(CalendarTodoDialog).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(detachedFocus).not.toHaveBeenCalled()

    activeElement.mockReturnValue(null)
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    wrapper.findComponent(CalendarTodoDialog).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(detachedFocus).not.toHaveBeenCalled()
    activeElement.mockRestore()
    wrapper.unmount()
  })

  it('待办从仓库消失时自动收起详情弹层', async () => {
    const todo = at(copyTodoFixtures(), 0)
    mocks.fetchTodos.mockResolvedValue([todo])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([], [todo], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    expect(wrapper.findComponent(CalendarTodoDialog).exists()).toBe(true)
    useTodosStore().itemsById = {}
    await nextTick()
    expect(wrapper.findComponent(CalendarTodoDialog).exists()).toBe(false)
    wrapper.unmount()
  })

  it('日程点击才打开日程编辑器', async () => {
    const wrapper = await mountCalendar()
    const item = toCalendarItems([eventAt(0)], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await flushPromises()
    expect(mocks.push).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="event-editor"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('工具栏切换视图、导航与今天均写入路由，标签筛选落到 store', async () => {
    const wrapper = await mountCalendar()
    const toolbar = wrapper.findComponent(CalendarToolbar)

    toolbar.vm.$emit('update:view', 'week')
    await nextTick()
    expect(mocks.replace).toHaveBeenLastCalledWith({
      query: { view: 'week', date: '2026-11-28' },
    })

    toolbar.vm.$emit('next')
    await nextTick()
    // mock 路由不会回写 query，changeView 仅写入目标路由，当前视图仍为月视图。
    expect(mocks.replace).toHaveBeenLastCalledWith({
      query: { view: 'month', date: '2026-12-01' },
    })

    toolbar.vm.$emit('previous')
    toolbar.vm.$emit('today')
    await nextTick()
    expect(mocks.replace).toHaveBeenCalledTimes(4)

    toolbar.vm.$emit('update:selectedTag', 7)
    expect(useEventsStore().filters.tag).toBe(7)
    wrapper.unmount()
  })

  it('新建、编辑、删除日程成功时关闭编辑器并提示', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    mocks.createEvent.mockResolvedValue({ ...event, id: 77, title: '新日程' })
    const wrapper = await mountCalendar()

    // 新建入口已随页头移到工具栏，视图层只需响应工具栏的 create 事件。
    wrapper.findComponent(CalendarToolbar).vm.$emit('create')
    await nextTick()
    const createEditor = wrapper.findComponent(EventEditDialog)
    expect(createEditor.exists()).toBe(true)
    createEditor.vm.$emit('save', null, {
      title: '新日程',
      starts_at: event.starts_at,
      ends_at: event.ends_at,
    })
    await flushPromises()
    expect(mocks.createEvent).toHaveBeenCalledTimes(1)
    expect(useSnackbarState().state.message).toBe('日程已创建。')
    expect(wrapper.findComponent(EventEditDialog).exists()).toBe(false)

    const item = toCalendarItems([event], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    mocks.updateEvent.mockResolvedValue({ ...event, title: '改名' })
    wrapper.findComponent(EventEditDialog).vm.$emit('save', event.id, {
      title: '改名',
      starts_at: event.starts_at,
      ends_at: event.ends_at,
    })
    await flushPromises()
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      event.id,
      expect.objectContaining({ title: '改名' }),
    )
    expect(useSnackbarState().state.message).toBe('日程修改已保存。')

    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    mocks.removeEvent.mockResolvedValue(undefined)
    wrapper.findComponent(EventEditDialog).vm.$emit('remove', event.id)
    await flushPromises()
    expect(mocks.removeEvent).toHaveBeenCalledWith(event.id)
    expect(useSnackbarState().state.message).toBe('日程已删除。')
    expect(wrapper.findComponent(EventEditDialog).exists()).toBe(false)
    wrapper.unmount()
  })

  it('保存与删除失败提示并保留编辑器，提交中忽略重复操作', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([event], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }

    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    mocks.updateEvent.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '保存失败', null),
    )
    const editor = wrapper.findComponent(EventEditDialog)
    editor.vm.$emit('save', event.id, {
      title: '失败',
      starts_at: event.starts_at,
      ends_at: event.ends_at,
    })
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('保存失败')
    expect(wrapper.findComponent(EventEditDialog).exists()).toBe(true)

    const pendingSave = deferred<Event>()
    mocks.updateEvent.mockReturnValueOnce(pendingSave.promise)
    editor.vm.$emit('save', event.id, {
      title: '并发保存',
      starts_at: event.starts_at,
      ends_at: event.ends_at,
    })
    editor.vm.$emit('save', event.id, {
      title: '重复保存',
      starts_at: event.starts_at,
      ends_at: event.ends_at,
    })
    expect(mocks.updateEvent).toHaveBeenCalledTimes(2)
    pendingSave.resolve(event)
    await flushPromises()

    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    mocks.removeEvent.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '删除失败', null),
    )
    const deleteEditor = wrapper.findComponent(EventEditDialog)
    deleteEditor.vm.$emit('remove', event.id)
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('删除失败')
    expect(wrapper.findComponent(EventEditDialog).exists()).toBe(true)

    const pendingRemove = deferred<undefined>()
    mocks.removeEvent.mockReturnValueOnce(pendingRemove.promise)
    deleteEditor.vm.$emit('remove', event.id)
    deleteEditor.vm.$emit('remove', event.id)
    expect(mocks.removeEvent).toHaveBeenCalledTimes(2)
    pendingRemove.resolve(undefined)
    await flushPromises()
    wrapper.unmount()
  })

  it('route 携带 create=1 时自动打开编辑器并在关闭时移除查询参数', async () => {
    mocks.route.query = { view: 'month', date: '2026-11-28', create: '1' }
    const wrapper = await mountCalendar()
    const editor = wrapper.findComponent(EventEditDialog)
    expect(editor.exists()).toBe(true)

    editor.vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.findComponent(EventEditDialog).exists()).toBe(false)
    expect(mocks.replace).toHaveBeenLastCalledWith({
      query: { view: 'month', date: '2026-11-28' },
    })
    wrapper.unmount()
  })

  it('范围内与逾期待办参与投影，日视图隐藏侧栏', async () => {
    mocks.fetchTodos.mockResolvedValue(copyTodoFixtures().slice(0, 4))
    const monthWrapper = await mountCalendar()
    const sidebar = monthWrapper.findComponent(CalendarSidebar)
    expect(sidebar.exists()).toBe(true)
    expect(sidebar.props('items')).not.toEqual([])
    monthWrapper.unmount()

    mocks.route.query = { view: 'day', date: '2026-11-28' }
    const dayWrapper = await mountCalendar()
    expect(dayWrapper.findComponent(CalendarDayView).exists()).toBe(true)
    expect(dayWrapper.findComponent(CalendarSidebar).exists()).toBe(false)
    dayWrapper.unmount()
  })

  it('待办加载失败显示警告，可重试或关闭提示', async () => {
    mocks.fetchTodos.mockReset()
    mocks.fetchTodos
      .mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '待办加载失败', null))
      .mockResolvedValue([])
    const retryWrapper = await mountCalendar()
    expect(retryWrapper.text()).toContain('待办加载失败')

    const retry = retryWrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    await retry?.trigger('click')
    await flushPromises()
    expect(retryWrapper.text()).not.toContain('待办加载失败')
    retryWrapper.unmount()

    mocks.fetchTodos.mockReset()
    mocks.fetchTodos
      .mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '待办再次失败', null))
      .mockResolvedValue([])
    const closeWrapper = await mountCalendar()
    expect(closeWrapper.text()).toContain('待办再次失败')

    closeWrapper.findAllComponents(VAlert)[0]?.vm.$emit('click:close')
    await nextTick()
    expect(closeWrapper.text()).not.toContain('待办再次失败')
    closeWrapper.unmount()
  })

  it('过期的范围响应返回后不覆盖最新状态', async () => {
    const wrapper = await mountCalendar()
    const stale = deferred<Event[]>()
    mocks.fetchEvents.mockReset()
    mocks.fetchEvents.mockReturnValueOnce(stale.promise).mockResolvedValueOnce([])
    const toolbar = wrapper.findComponent(CalendarToolbar)

    toolbar.vm.$emit('update:view', 'week')
    await nextTick()
    toolbar.vm.$emit('update:view', 'day')
    await flushPromises()

    stale.resolve([eventAt(0)])
    await flushPromises()
    expect(useEventsStore().inRange).toEqual([])
    wrapper.unmount()
  })

  it('待办与已删除日程的拖拽被忽略，改期确认支持并发保护与取消', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const wrapper = await mountCalendar()
    const month = wrapper.findComponent(CalendarMonthView)
    const eventItem = toCalendarItems([event], [], null)[0]
    const todoItem = toCalendarItems([], [at(copyTodoFixtures(), 0)], null)[0]
    if (eventItem === undefined || todoItem === undefined) {
      throw new Error('缺少投影')
    }

    month.vm.$emit('drop', {
      item: todoItem,
      startsAt: '2026-11-29T09:00:00.000Z',
      allDay: false,
    })
    await nextTick()
    expect(wrapper.findComponent(RescheduleConfirmDialog).props('modelValue')).toBe(false)

    month.vm.$emit('drop', {
      item: { ...eventItem, sourceId: 999 },
      startsAt: '2026-11-29T09:00:00.000Z',
      allDay: false,
    })
    await nextTick()
    expect(wrapper.findComponent(RescheduleConfirmDialog).props('modelValue')).toBe(false)

    month.vm.$emit('drop', {
      item: eventItem,
      startsAt: '2026-11-29T09:00:00.000Z',
      allDay: false,
    })
    await nextTick()
    const dialog = wrapper.findComponent(RescheduleConfirmDialog)
    const payload = dialog.props('payload') as EventReschedulePayload
    expect(dialog.props('modelValue')).toBe(true)

    const pending = deferred<Event>()
    mocks.updateEvent.mockReturnValueOnce(pending.promise)
    dialog.vm.$emit('confirm', payload)
    dialog.vm.$emit('confirm', payload)
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1)
    pending.resolve({ ...event, starts_at: payload.startsAt })
    await flushPromises()

    const store = useEventsStore()
    store.mutationPendingIds.add(String(event.id))
    useSnackbarState().runAction()
    await flushPromises()
    expect(useSnackbarState().state.message).toBe('日程已改期。')
    store.mutationPendingIds.delete(String(event.id))

    dialog.vm.$emit('confirm', { ...payload, id: 999 })
    await flushPromises()
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1)

    dialog.vm.$emit('cancel')
    await nextTick()
    expect(dialog.props('modelValue')).toBe(false)
    dialog.vm.$emit('update:modelValue', false)
    await nextTick()
    wrapper.unmount()
  })

  it('范围请求尚未建立时页面仍可渲染', async () => {
    const wrapper = await mountCalendar()
    useEventsStore().rangeRequests = {}
    await nextTick()
    expect(wrapper.find('.calendar-view-stage').exists()).toBe(true)
    expect(wrapper.findComponent(AppEmptyState).exists()).toBe(false)
    wrapper.unmount()
  })

  it('本地视图偏好作为非法 query 的回退来源', async () => {
    localStorage.setItem('daily-suite.calendar.view-mode', 'week')
    const wrapper = await mountCalendar()
    expect(wrapper.findComponent(CalendarWeekView).exists()).toBe(true)
    expect(useEventsStore().hasViewPreference).toBe(true)
    wrapper.unmount()
  })

  it('范围内待办成功但逾期请求失败时仍提示错误', async () => {
    mocks.fetchTodos.mockReset()
    mocks.fetchTodos
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '逾期加载失败', null))
    const wrapper = await mountCalendar()
    expect(wrapper.text()).toContain('逾期加载失败')
    wrapper.unmount()
  })

  it('首次范围加载失败显示错误态并可重试', async () => {
    mocks.fetchEvents.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '范围加载失败', null),
    )
    const wrapper = await mountCalendar()
    expect(wrapper.text()).toContain('范围加载失败')

    await wrapper.find('.app-error-state button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('范围加载失败')
    wrapper.unmount()
  })

  it('实体处于提交状态时保存被忽略', async () => {
    const event = eventAt(0)
    mocks.fetchEvents.mockResolvedValue([event])
    const wrapper = await mountCalendar()
    const item = toCalendarItems([event], [], null)[0]
    if (item === undefined) {
      throw new Error('缺少日程投影')
    }
    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await nextTick()
    useEventsStore().mutationPendingIds.add(String(event.id))

    wrapper.findComponent(EventEditDialog).vm.$emit('save', event.id, {
      title: '被拦截',
      starts_at: event.starts_at,
      ends_at: event.ends_at,
    })
    await flushPromises()
    expect(mocks.updateEvent).not.toHaveBeenCalled()
    expect(wrapper.findComponent(EventEditDialog).exists()).toBe(true)
    wrapper.unmount()
  })

  it('同一时间多次重试时旧的范围请求被丢弃', async () => {
    mocks.fetchTodos.mockReset()
    mocks.fetchTodos
      .mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '待办加载失败', null))
      .mockResolvedValue([])
    const wrapper = await mountCalendar()
    const retry = wrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    if (retry === undefined) {
      throw new Error('缺少重试按钮')
    }

    const stale = deferred<Event[]>()
    mocks.fetchEvents.mockReset()
    mocks.fetchEvents.mockReturnValueOnce(stale.promise).mockResolvedValue([])
    const first = retry.trigger('click')
    const second = retry.trigger('click')
    await flushPromises()

    stale.resolve([eventAt(0)])
    await flushPromises()
    await Promise.all([first, second])
    expect(useEventsStore().inRange).toEqual([])
    wrapper.unmount()
  })
})
