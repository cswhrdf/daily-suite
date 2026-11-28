import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Todo } from '@/api/todos'
import TodoBoardColumn from '@/components/todos/TodoBoardColumn.vue'
import TodoBoardView from '@/components/todos/TodoBoardView.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'
import type { TodoMovePayload } from '@/types/todo'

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
    expect(wrapper.findComponent(VueDraggable).props('animation')).toBe(300)
    expect(wrapper.findComponent(VueDraggable).props('disabled')).toBe(true)
    expect(wrapper.text()).toContain('进行中')
    await wrapper.setProps({ pendingIds: new Set<string>(), disabled: true, loading: false })
    expect(wrapper.findComponent(VueDraggable).props('disabled')).toBe(true)
    wrapper.unmount()
  })

  it('拖拽结束按组件最新顺序组装 orderedIds，非法元素不产生事件', () => {
    const fixtures = copyTodoFixtures()
    const wrapper = mount(TodoBoardColumn, {
      props: {
        status: 'pending',
        items: [at(fixtures, 0), at(fixtures, 3)],
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
    })
    const exposed = wrapper.vm as unknown as {
      finishMove: (event: { item: HTMLElement; to: HTMLElement }) => void
      updateItems: (items: Todo[]) => void
    }

    function todoElement(id: string): HTMLElement {
      const element = document.createElement('article')
      element.dataset['todoId'] = id
      return element
    }
    function columnElement(status?: string): HTMLElement {
      const element = document.createElement('div')
      if (status !== undefined) {
        element.dataset['status'] = status
      }
      return element
    }

    // 同列排序：DOM 仍是拖动前的旧顺序（id1 在前），必须以 @update:model-value 的新顺序为准
    const sameColumn = columnElement('pending')
    sameColumn.append(todoElement('1'), todoElement('4'))
    exposed.updateItems([at(fixtures, 3), at(fixtures, 0)])
    exposed.finishMove({ item: todoElement('4'), to: sameColumn })

    // 跨列拖入非空目标列：以目标列最新数据顺序为准，不读 DOM
    exposed.updateItems([at(fixtures, 2), at(fixtures, 0)])
    exposed.finishMove({ item: todoElement('1'), to: columnElement('done') })

    // 空目标列：数据中尚未包含拖入项时补到末尾，不得漏项
    exposed.updateItems([])
    exposed.finishMove({ item: todoElement('1'), to: columnElement('in_progress') })

    // 目标列 DOM 夹带非法 data-todo-id 不再影响结果，只取组件数据
    const dirty = columnElement('done')
    dirty.append(todoElement('abc'), todoElement('0'), todoElement('-2'))
    exposed.finishMove({ item: todoElement('4'), to: dirty })

    expect(wrapper.emitted('dragEnd')).toEqual([
      [{ todoId: 4, targetStatus: 'pending', orderedIds: [4, 1] }],
      [{ todoId: 1, targetStatus: 'done', orderedIds: [3, 1] }],
      [{ todoId: 1, targetStatus: 'in_progress', orderedIds: [1] }],
      [{ todoId: 4, targetStatus: 'done', orderedIds: [4] }],
    ])

    // 被拖元素 id 非法、目标列状态缺失或非法时不产生事件
    exposed.finishMove({ item: todoElement('invalid'), to: sameColumn })
    exposed.finishMove({ item: todoElement('0'), to: sameColumn })
    exposed.finishMove({ item: todoElement('1'), to: columnElement('invalid') })
    exposed.finishMove({ item: todoElement('1'), to: columnElement() })
    expect(wrapper.emitted('dragEnd')).toHaveLength(4)

    const next = [at(fixtures, 3)]
    exposed.updateItems(next)
    const updateEmits = wrapper.emitted('update:items') ?? []
    expect(updateEmits[updateEmits.length - 1]).toEqual([next])

    wrapper.findComponent(TodoListItem).vm.$emit('status', 1, 'done')
    expect(wrapper.emitted('status')).toEqual([[1, 'done']])
    wrapper.findComponent(TodoListItem).vm.$emit('edit', at(copyTodoFixtures(), 0))
    expect(wrapper.emitted('edit')).toEqual([[at(copyTodoFixtures(), 0)]])
    wrapper.unmount()
  })
})

describe('TodoBoardView', () => {
  it('跨列拖入非空目标列时转发目标列完整顺序', async () => {
    const todos = copyTodoFixtures().filter((todo) => todo.parent_id === null)
    const wrapper = mount(TodoBoardView, {
      props: { todos, pendingIds: new Set<string>(), subtasksOf: () => [] },
    })
    const exposed = wrapper.vm as unknown as {
      updateColumn: (status: 'done', items: typeof todos) => void
      onDragEnd: (payload: TodoMovePayload) => void
    }
    const next = [at(todos, 2), at(todos, 0)]
    exposed.updateColumn('done', next)
    await nextTick()

    const payload: TodoMovePayload = { todoId: 1, targetStatus: 'done', orderedIds: [3, 1, 4] }
    exposed.onDragEnd(payload)
    expect(wrapper.emitted('move')).toEqual([[payload]])

    const columns = wrapper.findAllComponents(TodoBoardColumn)
    const fromColumn: TodoMovePayload = {
      todoId: 2,
      targetStatus: 'pending',
      orderedIds: [4, 2],
    }
    columns[1]?.vm.$emit('dragEnd', fromColumn)
    expect(wrapper.emitted('move')?.[1]).toEqual([fromColumn])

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
