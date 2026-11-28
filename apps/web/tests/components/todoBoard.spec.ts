import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import TodoBoardColumn from '@/components/todos/TodoBoardColumn.vue'
import TodoBoardView from '@/components/todos/TodoBoardView.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'

import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'

const mocks = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: mocks.smAndDown }) }
})

beforeEach(() => {
  mocks.smAndDown = false
})

describe('TodoBoardColumn', () => {
  it('三列标题、数量、空列放置区和新建入口常驻', async () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        status: 'pending',
        items: [],
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
    })
    expect(wrapper.text()).toContain('未开始')
    expect(wrapper.text()).toContain('0 项')
    expect(wrapper.find('[data-test="todo-empty-pending"]').exists()).toBe(true)
    await wrapper.find('[data-test="todo-create-pending"]').trigger('click')
    await wrapper.find('[data-test="todo-empty-pending"]').trigger('click')
    expect(wrapper.emitted('create')).toEqual([['pending'], ['pending']])
    wrapper.unmount()
  })

  it('pending 或显式 disabled 时禁用拖拽，加载仍保留列标题', async () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        status: 'in_progress',
        items: [at(copyTodoFixtures(), 1)],
        pendingIds: new Set(['move']),
        subtasksOf: () => [],
        loading: true,
      },
    })
    expect(wrapper.findComponent(VueDraggable).props('disabled')).toBe(true)
    expect(wrapper.text()).toContain('进行中')
    await wrapper.setProps({ pendingIds: new Set<string>(), disabled: true, loading: false })
    expect(wrapper.findComponent(VueDraggable).props('disabled')).toBe(true)
    wrapper.unmount()
  })

  it('拖拽结束识别任务和目标列，非法元素不产生事件', () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        status: 'pending',
        items: [at(copyTodoFixtures(), 0)],
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
    })
    const exposed = wrapper.vm as unknown as {
      finishMove: (event: { item: HTMLElement; to: HTMLElement }) => void
      updateItems: (items: ReturnType<typeof copyTodoFixtures>) => void
    }
    const item = document.createElement('article')
    item.dataset['todoId'] = '1'
    const to = document.createElement('div')
    to.dataset['status'] = 'done'
    exposed.finishMove({ item, to })
    item.dataset['todoId'] = 'invalid'
    exposed.finishMove({ item, to })
    to.dataset['status'] = 'invalid'
    item.dataset['todoId'] = '1'
    exposed.finishMove({ item, to })
    expect(wrapper.emitted('dragEnd')).toEqual([[1, 'done']])

    const next = [at(copyTodoFixtures(), 3)]
    exposed.updateItems(next)
    expect(wrapper.emitted('update:items')).toEqual([[next]])

    wrapper.findComponent(TodoListItem).vm.$emit('status', 1, 'done')
    expect(wrapper.emitted('status')).toEqual([[1, 'done']])
    wrapper.findComponent(TodoListItem).vm.$emit('edit', at(copyTodoFixtures(), 0))
    expect(wrapper.emitted('edit')).toEqual([[at(copyTodoFixtures(), 0)]])
    wrapper.unmount()
  })
})

describe('TodoBoardView', () => {
  it('跨列拖拽发出目标状态及目标列完整顺序', async () => {
    const todos = copyTodoFixtures().filter((todo) => todo.parent_id === null)
    const wrapper = mount(TodoBoardView, {
      props: { todos, pendingIds: new Set<string>(), subtasksOf: () => [] },
    })
    const exposed = wrapper.vm as unknown as {
      updateColumn: (status: 'done', items: typeof todos) => void
      onDragEnd: (todoId: number, status: 'done') => void
    }
    const next = [at(todos, 2), at(todos, 0)]
    exposed.updateColumn('done', next)
    await nextTick()
    exposed.onDragEnd(1, 'done')
    expect(wrapper.emitted('move')).toEqual([
      [{ todoId: 1, targetStatus: 'done', orderedIds: [3, 1] }],
    ])

    const columns = wrapper.findAllComponents(TodoBoardColumn)
    columns[0]?.vm.$emit('create', 'pending')
    columns[0]?.vm.$emit('status', 1, 'done')
    columns[0]?.vm.$emit('edit', at(todos, 0))
    expect(wrapper.emitted('create')).toEqual([['pending']])
    expect(wrapper.emitted('status')).toEqual([[1, 'done']])
    expect(wrapper.emitted('edit')).toEqual([[at(todos, 0)]])

    columns[2]?.vm.$emit('update:items', [at(todos, 2)])
    await nextTick()
    expect(columns[2]?.props('items')).toEqual([at(todos, 2)])
    wrapper.unmount()
  })

  it('smAndDown 使用横向滚动容器和 280px 列宽类', () => {
    mocks.smAndDown = true
    const wrapper = mount(TodoBoardView, {
      props: { todos: [], pendingIds: new Set<string>(), subtasksOf: () => [] },
    })
    expect(wrapper.find('.todo-board-view-mobile').exists()).toBe(true)
    expect(wrapper.findAllComponents(TodoBoardColumn)).toHaveLength(3)
    wrapper.unmount()
  })
})
