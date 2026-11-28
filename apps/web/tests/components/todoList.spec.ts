import { mount } from '@vue/test-utils'
import { VSelect, VTextField } from 'vuetify/components'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import TagFilterMenu from '@/components/tags/TagFilterMenu.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'
import TodoListView from '@/components/todos/TodoListView.vue'
import TodoToolbar from '@/components/todos/TodoToolbar.vue'

import { tagFixtures } from '../fixtures/entities'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'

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
    await wrapper.find('[data-test="todo-edit"]').trigger('click')
    expect(wrapper.emitted('edit')).toEqual([[todo]])

    const exposed = wrapper.vm as unknown as { changeStatus: (value: unknown) => void }
    exposed.changeStatus(true)
    exposed.changeStatus(null)
    expect(wrapper.emitted('status')).toEqual([
      [1, 'done'],
      [1, 'pending'],
    ])
    wrapper.unmount()
  })

  it('完成态显示完成时间和恢复名称，提交中复选框禁用', () => {
    const wrapper = mount(TodoListItem, {
      props: { todo: at(copyTodoFixtures(), 2), subtasks: [], busy: true },
    })
    expect(wrapper.text()).toContain('完成于')
    expect(wrapper.text()).toContain('已完成')
    expect(wrapper.find('[aria-label^="恢复待办"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="todo-status-3"] input').attributes('disabled')).toBeDefined()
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
})

describe('TodoListView', () => {
  it('按今天、本周、收集箱、稍后分组并转发状态参数', () => {
    const todos = copyTodoFixtures().filter((todo) => todo.parent_id === null)
    const later = { ...at(todos, 0), id: 30, due_at: '2027-01-01T00:00:00Z' }
    const wrapper = mount(TodoListView, {
      props: {
        todos: [...todos, later],
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
    })

    expect(wrapper.find('[data-test="todo-group-today"]').text()).toContain('2 项')
    expect(wrapper.find('[data-test="todo-group-week"]').text()).toContain('1 项')
    expect(wrapper.find('[data-test="todo-group-inbox"]').text()).toContain('1 项')
    expect(wrapper.find('[data-test="todo-group-later"]').text()).toContain('1 项')

    wrapper.findAllComponents(TodoListItem)[0]?.vm.$emit('status', 1, 'done')
    wrapper.findAllComponents(TodoListItem)[0]?.vm.$emit('edit', at(todos, 0))
    expect(wrapper.emitted('status')).toEqual([[1, 'done']])
    expect(wrapper.emitted('edit')).toEqual([[at(todos, 0)]])
    wrapper.unmount()
  })

  it('加载时保留全部分组标题并展示骨架屏', () => {
    const wrapper = mount(TodoListView, {
      props: { todos: [], pendingIds: new Set<string>(), subtasksOf: () => [], loading: true },
    })
    expect(wrapper.findAll('.todo-list-group-header')).toHaveLength(4)
    expect(wrapper.findAll('[data-test="todo-list-loading"]')).toHaveLength(4)
    wrapper.unmount()
  })

  it('无待办且非加载态时分组展示空态文案', () => {
    const wrapper = mount(TodoListView, {
      props: { todos: [], pendingIds: new Set<string>(), subtasksOf: () => [] },
      global: { stubs: { TodoListItem: true } },
    })
    expect(wrapper.findAll('.todo-list-group-empty')).toHaveLength(4)
    expect(wrapper.text()).toContain('此分组暂无待办')
    expect(wrapper.findAll('[data-test="todo-list-loading"]')).toHaveLength(0)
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

    expect(wrapper.emitted('update:view')).toEqual([['today']])
    expect(wrapper.emitted('update:viewMode')).toEqual([['list']])
    expect(wrapper.emitted('update:search')?.at(-1)).toEqual(['采购'])
    expect(wrapper.emitted('update:selectedTag')).toEqual([[2]])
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
    await wrapper.find('[data-test="todo-clear-filters"]').trigger('click')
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
