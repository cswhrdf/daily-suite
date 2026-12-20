import { flushPromises, mount } from '@vue/test-utils'
import { VInfiniteScroll, VSelect, VTextField, VVirtualScroll } from 'vuetify/components'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppSkeleton from '@/components/shared/AppSkeleton.vue'
import TagFilterMenu from '@/components/tags/TagFilterMenu.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'
import TodoListView from '@/components/todos/TodoListView.vue'
import TodoToolbar from '@/components/todos/TodoToolbar.vue'
import type { TodoTimeGroup } from '@/types/todo'
import { formatTodoDate, TODO_TIME_GROUPS } from '@/utils/todos'

import { tagFixtures } from '../fixtures/entities'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('components/TodoList')
  void allure.layer('unit')
  void allure.severity('normal')
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TodoListItem', () => {
  it('同时展示优先级文字图标、截止时间和子任务进度，并发出编辑与状态事件', async () => {
    const todos = copyTodoFixtures()
    const todo = at(todos, 0)
    const wrapper = mount(TodoListItem, {
      props: {
        todo,
        subtasks: todos.filter((item) => item.parent_id === todo.id),
        draggable: true,
      },
    })

    expect(wrapper.text()).toContain('高优先级')
    expect(wrapper.text()).toContain('子任务 1 / 2')
    expect(wrapper.text()).toContain('50%')
    expect(wrapper.find('[data-test="todo-edit"]').attributes('aria-label')).toBe(
      '编辑待办“整理本周家庭采购清单”',
    )

    const title = wrapper.find('[data-test="todo-title-1"]')
    expect(title.attributes('aria-label')).toBe('完成待办“整理本周家庭采购清单”')
    expect(title.attributes('aria-pressed')).toBe('false')
    await title.trigger('click')
    expect(wrapper.emitted('status')).toEqual([[1, 'done']])

    const exposed = wrapper.vm as unknown as { changeStatus: (value: unknown) => void }
    exposed.changeStatus(true)
    exposed.changeStatus(null)
    expect(wrapper.emitted('status')).toEqual([
      [1, 'done'],
      [1, 'done'],
      [1, 'pending'],
    ])
    wrapper.unmount()
  })

  it('点击编辑入口、描述与元信息打开编辑，避让区不误触', async () => {
    const todos = copyTodoFixtures()
    const todo = at(todos, 0)
    const wrapper = mount(TodoListItem, {
      props: {
        todo,
        subtasks: todos.filter((item) => item.parent_id === todo.id),
        draggable: true,
      },
    })

    const editButton = wrapper.find('[data-test="todo-edit-button"]')
    expect(editButton.attributes('aria-label')).toBe('编辑待办“整理本周家庭采购清单”')
    expect(editButton.attributes('class')).toContain('v-btn--size-x-small')
    await editButton.trigger('click')
    await wrapper.find('[data-test="todo-edit"]').trigger('click')
    await wrapper.find('.todo-list-item-description').trigger('click')
    await wrapper.find('.todo-list-item-meta').trigger('click')
    expect(wrapper.emitted('edit')).toEqual([[todo], [todo], [todo], [todo]])

    await wrapper.find('[data-test="todo-status-1"]').trigger('click')
    await wrapper.find('.todo-board-drag-handle').trigger('click')
    await wrapper.find('.todo-list-item-heading .v-chip').trigger('click')
    await wrapper.find('.todo-list-item-meta .v-chip').trigger('click')
    await wrapper.find('.tag-chip-list .v-chip').trigger('click')
    await wrapper.find('.todo-list-item-subtasks').trigger('click')
    expect(wrapper.emitted('edit')).toHaveLength(4)
    wrapper.unmount()
  })

  it('完成态显示完成时间和恢复名称，提交中复选框禁用', async () => {
    const wrapper = mount(TodoListItem, {
      props: { todo: at(copyTodoFixtures(), 2), subtasks: [], busy: true },
    })
    expect(wrapper.text()).toContain('完成于')
    expect(wrapper.text()).toContain('已完成')
    expect(wrapper.find('[aria-label^="恢复待办"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="todo-status-3"] input').attributes('disabled')).toBeDefined()

    const title = wrapper.find('[data-test="todo-title-3"]')
    expect(title.attributes('aria-pressed')).toBe('true')
    expect(title.attributes('aria-label')).toBe('恢复待办“给绿植浇水”')
    await title.trigger('click')
    expect(wrapper.emitted('status')).toEqual([[3, 'pending']])
    wrapper.unmount()
  })

  it('逾期有文字与图标，不只依赖颜色', () => {
    const wrapper = mount(TodoListItem, {
      props: { todo: at(copyTodoFixtures(), 3), subtasks: [] },
    })
    expect(wrapper.text()).toContain('已逾期')
    expect(wrapper.find('.todo-list-item-overdue').exists()).toBe(true)
    wrapper.unmount()
  })

  it('重复任务显示循环图标与时间段，缺失开始时间时回退下次到期', async () => {
    const todo = {
      ...at(copyTodoFixtures(), 0),
      starts_at: '2026-12-01T08:09:10Z',
      due_at: '2026-12-01T09:10:11Z',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE,FR',
    }
    const wrapper = mount(TodoListItem, { props: { todo, subtasks: [] } })
    const recurrence = wrapper.find('[data-test="todo-recurrence-1"]')
    expect(recurrence.html()).toContain('mdi-repeat')
    expect(recurrence.text()).toBe(
      `${formatTodoDate(todo.starts_at, 'zh-CN')} ~ ${formatTodoDate(todo.due_at, 'zh-CN')}`,
    )
    expect(wrapper.text()).not.toContain('截止')

    await wrapper.setProps({ todo: { ...todo, starts_at: null } })
    expect(wrapper.find('[data-test="todo-recurrence-1"]').text()).toContain('下次到期')
    await wrapper.setProps({ todo: { ...todo, starts_at: null, due_at: null } })
    expect(wrapper.find('[data-test="todo-recurrence-1"]').text()).toBe('')
    await wrapper.setProps({ todo: { ...todo, due_at: null } })
    expect(wrapper.find('[data-test="todo-recurrence-1"]').text()).toBe('')
    await wrapper.find('[data-test="todo-title-1"]').trigger('click')
    expect(wrapper.emitted('status')).toEqual([[1, 'done']])

    await wrapper.setProps({ todo: { ...todo, rrule: '' } })
    expect(wrapper.find('[data-test="todo-recurrence-1"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('截止')
    wrapper.unmount()
  })
})

describe('TodoListView', () => {
  function emptyGroups(): Record<TodoTimeGroup, ReturnType<typeof copyTodoFixtures>> {
    return { today: [], week: [], inbox: [], later: [] }
  }

  const baseProps = (
    todos: Record<TodoTimeGroup, ReturnType<typeof copyTodoFixtures>>,
  ): InstanceType<typeof TodoListView>['$props'] => ({
    counts: { today: 0, week: 0, inbox: 0, later: 0 },
    groups: TODO_TIME_GROUPS,
    hasMore: () => false,
    loadingMore: { today: false, week: false, inbox: false, later: false },
    loadMore: vi.fn(() => Promise.resolve()),
    pendingIds: new Set<string>(),
    subtasksOf: () => [],
    todos,
  })

  it('直接渲染服务端分组与总数，并转发状态和编辑事件', () => {
    const fixtures = copyTodoFixtures()
    const todos = emptyGroups()
    // 此日期属于本地 later，但服务端把它放在 today；组件不得再次按日期换桶。
    todos.today = [{ ...at(fixtures, 0), due_at: '2027-01-01T00:00:00Z' }, at(fixtures, 3)]
    todos.week = [at(fixtures, 1)]
    todos.inbox = [at(fixtures, 2)]
    todos.later = [{ ...at(fixtures, 0), id: 30 }]
    const wrapper = mount(TodoListView, {
      props: {
        ...baseProps(todos),
        counts: { today: 20, week: 1, inbox: 1, later: 1 },
      },
    })

    expect(wrapper.findAll('[data-test^="todo-group-"]')).toHaveLength(4)
    expect(wrapper.find('[data-test="todo-group-today"]').text()).toContain('20 项')
    expect(wrapper.find('[data-test="todo-group-inbox"]').text()).toContain('待定')
    expect(wrapper.find('[data-test="todo-group-inbox"]').text()).toContain('未设置截止时间的待办')
    expect(wrapper.findAll('.todo-list-group-hint')).toHaveLength(1)
    const virtuals = wrapper.findAllComponents(VVirtualScroll)
    expect(virtuals).toHaveLength(4)
    expect(virtuals[0]?.props('renderless')).toBe(true)
    expect(virtuals[0]?.props('itemKey')).toBe('id')
    expect(virtuals[0]?.props('items')).toEqual(todos.today)

    wrapper.findAllComponents(TodoListItem)[0]?.vm.$emit('status', 1, 'done')
    wrapper.findAllComponents(TodoListItem)[0]?.vm.$emit('edit', at(todos.today, 0))
    expect(wrapper.emitted('status')).toEqual([[1, 'done']])
    expect(wrapper.emitted('edit')).toEqual([[at(todos.today, 0)]])
    wrapper.unmount()
  })

  it('加载时保留可见分组标题并分别展示骨架屏', () => {
    const wrapper = mount(TodoListView, {
      props: { ...baseProps(emptyGroups()), loading: true },
    })
    expect(wrapper.findAll('[data-test^="todo-group-"]')).toHaveLength(4)
    expect(wrapper.findAll('[data-test="todo-list-loading"]')).toHaveLength(4)
    expect(wrapper.findAllComponents(AppSkeleton)).toHaveLength(8)
    wrapper.unmount()
  })

  it('只有非空分组在游标耗尽时显示加载完成，空分组保留自身空态', () => {
    const todos = emptyGroups()
    todos.today = [at(copyTodoFixtures(), 0)]
    const wrapper = mount(TodoListView, {
      props: baseProps(todos),
      global: {
        stubs: {
          VInfiniteScroll: { template: '<div><slot /><slot name="empty" /></div>' },
        },
      },
    })
    expect(wrapper.findAll('.todo-list-group-empty')).toHaveLength(3)
    expect(wrapper.findAll('.todo-list-group-complete')).toHaveLength(1)
    expect(wrapper.text().match(/已加载全部待办/g)).toHaveLength(1)
    expect(wrapper.text()).toContain('此分组暂无待办')
    wrapper.unmount()
  })

  it('加载指示只出现在有内容且可续页的分组，已耗尽和空分组不显示加载动画', () => {
    const todos = emptyGroups()
    todos.today = [at(copyTodoFixtures(), 0)]
    todos.inbox = [at(copyTodoFixtures(), 1)]
    const wrapper = mount(TodoListView, {
      props: {
        ...baseProps(todos),
        groups: ['today', 'week', 'inbox'],
        hasMore: (group) => group === 'today',
      },
      global: {
        stubs: {
          VInfiniteScroll: {
            template: '<div><slot /><slot name="loading" /><slot name="empty" /></div>',
          },
        },
      },
    })

    const today = wrapper.get('[data-test="todo-group-today"]')
    const emptyWeek = wrapper.get('[data-test="todo-group-week"]')
    const completeInbox = wrapper.get('[data-test="todo-group-inbox"]')
    expect(today.get('[data-test="todo-list-loading-more-today"]').text()).toBe('加载更多')
    expect(today.find('.v-progress-circular').exists()).toBe(true)
    expect(today.find('.todo-list-group-complete').exists()).toBe(true)
    expect(completeInbox.find('[data-test="todo-list-loading-more-inbox"]').exists()).toBe(false)
    expect(completeInbox.find('.v-progress-circular').exists()).toBe(false)
    expect(completeInbox.get('.todo-list-group-complete').text()).toBe('已加载全部待办')
    expect(emptyWeek.find('[data-test="todo-list-loading-more-week"]').exists()).toBe(false)
    expect(emptyWeek.find('.v-progress-circular').exists()).toBe(false)
    expect(emptyWeek.text()).toContain('此分组暂无待办')
    expect(emptyWeek.text()).not.toContain('加载更多')
    expect(emptyWeek.text()).not.toContain('已加载全部待办')
    wrapper.unmount()
  })

  it('空分组连续拉取空页，非空分组每次只取一页并处理完成、失败和加载中', async () => {
    const todos = emptyGroups()
    let hasMore = true
    const pages = [[], [at(copyTodoFixtures(), 0)]]
    const loadMore = vi.fn(async () => {
      todos.today = pages.shift() ?? []
      hasMore = pages.length > 0
      await wrapper.setProps({ todos: { ...todos } })
    })
    const wrapper = mount(TodoListView, {
      props: {
        ...baseProps(todos),
        groups: ['today'],
        hasMore: () => hasMore,
        loadMore,
      },
      global: { stubs: { VInfiniteScroll: true } },
    })
    const exposed = wrapper.vm as unknown as {
      loadNext: (group: TodoTimeGroup, event: { done: (status: string) => void }) => Promise<void>
      scrollTarget: (group: TodoTimeGroup) => HTMLElement | null
    }
    const done = vi.fn()
    await exposed.loadNext('today', { done })
    expect(loadMore).toHaveBeenCalledTimes(2)
    expect(done).toHaveBeenCalledWith('empty')

    hasMore = true
    const singleLoad = vi.fn(() => Promise.resolve())
    await wrapper.setProps({ loadMore: singleLoad })
    const ok = vi.fn()
    await exposed.loadNext('today', { done: ok })
    expect(singleLoad).toHaveBeenCalledTimes(1)
    expect(ok).toHaveBeenCalledWith('ok')

    hasMore = false
    const empty = vi.fn()
    await exposed.loadNext('today', { done: empty })
    expect(empty).toHaveBeenCalledWith('empty')
    expect(singleLoad).toHaveBeenCalledTimes(1)

    hasMore = true
    singleLoad.mockRejectedValueOnce(new Error('续页失败'))
    const failed = vi.fn()
    await exposed.loadNext('today', { done: failed })
    expect(failed).toHaveBeenCalledWith('error')

    await wrapper.setProps({
      loadingMore: { today: true, week: false, inbox: false, later: false },
    })
    const loading = vi.fn()
    await exposed.loadNext('today', { done: loading })
    expect(loading).toHaveBeenCalledWith('ok')
    expect(singleLoad).toHaveBeenCalledTimes(2)
    expect(exposed.scrollTarget('today')).toBe(
      wrapper.find('[data-test="todo-list-scroll-today"]').element,
    )
    expect(exposed.scrollTarget('week')).toBeNull()
    wrapper.unmount()
  })

  it('续页失败时各分组渲染自己的重试按钮', () => {
    const wrapper = mount(TodoListView, {
      props: { ...baseProps(emptyGroups()), groups: ['today'] },
      global: {
        stubs: {
          VInfiniteScroll: {
            template: '<div><slot /><slot name="error" :props="{ onClick: () => {} }" /></div>',
          },
        },
      },
    })
    expect(wrapper.find('[data-test="todo-load-more-retry-today"]').text()).toBe('重试')
    wrapper.unmount()
  })

  it('滚动容器触发的 load 事件复用同一套 loadNext 逻辑', async () => {
    const todos = emptyGroups()
    todos.today = [at(copyTodoFixtures(), 0)]
    const loadMore = vi.fn(() => Promise.resolve())
    const wrapper = mount(TodoListView, {
      props: { ...baseProps(todos), groups: ['today'], hasMore: () => true, loadMore },
      global: { stubs: { TodoListItem: true, VInfiniteScroll: true } },
    })
    const done = vi.fn()
    wrapper.findComponent(VInfiniteScroll).vm.$emit('load', { done })
    await flushPromises()
    expect(loadMore).toHaveBeenCalledWith('today')
    expect(done).toHaveBeenCalledWith('ok')
    wrapper.unmount()
  })

  it('60 条待办在组内只挂载可视窗口，DOM 不随总量线性增长', () => {
    const todos = emptyGroups()
    todos.today = Array.from({ length: 60 }, (_, index) => ({
      ...at(copyTodoFixtures(), 2),
      id: index + 1,
      title: `虚拟列表待办 ${String(index + 1)}`,
      position: index,
    }))
    const wrapper = mount(TodoListView, {
      props: { ...baseProps(todos), groups: ['today'] },
      global: { stubs: { TodoListItem: true, VInfiniteScroll: true } },
    })

    expect(wrapper.findComponent(VVirtualScroll).props('items')).toHaveLength(60)
    const rendered = wrapper.findAllComponents(TodoListItem)
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.length).toBeLessThan(todos.today.length)
    wrapper.unmount()
  })
})

describe('TodoToolbar', () => {
  it('时间筛选、视图切换、搜索和标签事件具有正确载荷', async () => {
    const wrapper = mount(TodoToolbar, {
      props: {
        priority: null,
        search: '',
        selectedTag: null,
        status: null,
        tags: [...tagFixtures],
        view: 'all' as const,
        viewMode: 'board' as const,
      },
      global: { stubs: { TagFilterMenu: true } },
    })

    await wrapper.find('[data-test="todo-view-today"]').trigger('click')
    await wrapper.find('[data-test="todo-mode-list"]').trigger('click')
    const search = wrapper.find('[data-test="todo-search"] input')
    await search.setValue('采购')
    wrapper.findComponent(TagFilterMenu).vm.$emit('update:modelValue', 2)
    await wrapper.find('[data-test="todo-create"]').trigger('click')

    expect(wrapper.emitted('update:view')).toEqual([['today']])
    expect(wrapper.emitted('create')).toEqual([[]])
    expect(wrapper.emitted('update:viewMode')).toEqual([['list']])
    expect(wrapper.emitted('update:search')?.at(-1)).toEqual(['采购'])
    expect(wrapper.emitted('update:selectedTag')).toEqual([[2]])
    expect(wrapper.find('[data-test="todo-clear-filters"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('非空筛选显示清除按钮并发出清除事件', async () => {
    const wrapper = mount(TodoToolbar, {
      props: {
        priority: 'high' as const,
        search: '',
        selectedTag: null,
        status: null,
        tags: [],
        view: 'all' as const,
        viewMode: 'list' as const,
      },
      global: { stubs: { TagFilterMenu: true } },
    })
    expect(wrapper.find('.todo-toolbar-main > [data-test="todo-clear-filters"]').exists()).toBe(
      false,
    )
    const clearButton = wrapper.find(
      '.todo-toolbar-bottom .todo-toolbar-controls > [data-test="todo-clear-filters"]',
    )
    expect(clearButton.exists()).toBe(true)
    await clearButton.trigger('click')
    expect(wrapper.emitted('clear')).toEqual([[]])
    wrapper.unmount()
  })

  it('状态与优先级只接受合法枚举，搜索清空回退空字符串', async () => {
    const wrapper = mount(TodoToolbar, {
      props: {
        priority: null,
        search: '',
        selectedTag: null,
        status: null,
        tags: [],
        view: 'all' as const,
        viewMode: 'list' as const,
      },
      global: { stubs: { TagFilterMenu: true } },
    })
    const selects = wrapper.findAllComponents(VSelect)
    selects[0]?.vm.$emit('update:modelValue', 'done')
    selects[0]?.vm.$emit('update:modelValue', '未知状态')
    selects[1]?.vm.$emit('update:modelValue', 'high')
    selects[1]?.vm.$emit('update:modelValue', '未知优先级')
    const search = wrapper
      .findAllComponents(VTextField)
      .find((field) => field.attributes('data-test') === 'todo-search')
    search?.vm.$emit('update:modelValue', null)
    await wrapper.find('[data-test="todo-mode-board"]').trigger('click')

    expect(wrapper.emitted('update:status')).toEqual([['done'], [null]])
    expect(wrapper.emitted('update:priority')).toEqual([['high'], [null]])
    expect(wrapper.emitted('update:search')).toEqual([['']])
    expect(wrapper.emitted('update:viewMode')).toEqual([['board']])
    wrapper.unmount()
  })
})
