import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { VInfiniteScroll } from 'vuetify/components'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Todo, TodoStatus } from '@/api/todos'
import TodoBoardColumn from '@/components/todos/TodoBoardColumn.vue'
import TodoBoardView from '@/components/todos/TodoBoardView.vue'
import TodoListItem from '@/components/todos/TodoListItem.vue'

import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('components/TodoBoard')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: mocks.smAndDown }) }
})

beforeEach(() => {
  mocks.smAndDown = false
})

const paginationProps = {
  hasMore: false,
  loadingMore: false,
  loadMore: () => Promise.resolve(),
}

describe('TodoBoardColumn', () => {
  it('三列标题、数量、空列放置区和新建入口常驻', async () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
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

  it('空列隐藏加载完成提示，有内容且游标耗尽才显示', async () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
        status: 'pending',
        items: [],
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
      global: {
        stubs: {
          VInfiniteScroll: { template: '<div><slot /><slot name="empty" /></div>' },
        },
      },
    })
    expect(wrapper.find('.todo-board-column-complete').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('已加载全部待办')

    await wrapper.setProps({ items: [at(copyTodoFixtures(), 0)] })
    expect(wrapper.find('.todo-board-column-complete').text()).toBe('已加载全部待办')

    const scroll = wrapper.find('[data-test="todo-scroll-pending"]')
    Object.defineProperty(scroll.element, 'scrollTop', { configurable: true, value: 600 })
    Object.defineProperty(scroll.element, 'scrollTo', { configurable: true, value: vi.fn() })
    scroll.element.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(scroll.find('[data-test="back-to-top"]').exists()).toBe(true)
    expect(scroll.find('[data-test="back-to-top"]').text()).toContain('回到顶部')
    wrapper.unmount()
  })

  it('pending 或显式 disabled 时禁用拖拽，加载仍保留列标题', async () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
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

  it('拖拽结束只上报被拖项与目标列，非法元素不产生事件', () => {
    const fixtures = copyTodoFixtures()
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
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

    // @end 在源列触发，源列数据已被 onRemove 移除被拖项，故只上报 id 与目标状态
    exposed.updateItems([at(fixtures, 3)])
    exposed.finishMove({ item: todoElement('4'), to: columnElement('pending') })

    // 跨列时也不能用源列数据拼顺序，目标列顺序由父组件自行组装
    exposed.updateItems([at(fixtures, 3)])
    exposed.finishMove({ item: todoElement('1'), to: columnElement('done') })

    // 目标列 DOM 夹带非法 data-todo-id 不再影响结果，只取被拖元素自身
    const dirty = columnElement('done')
    dirty.append(todoElement('abc'), todoElement('0'), todoElement('-2'))
    exposed.finishMove({ item: todoElement('4'), to: dirty })

    expect(wrapper.emitted('dragEnd')).toEqual([
      [{ todoId: 4, targetStatus: 'pending' }],
      [{ todoId: 1, targetStatus: 'done' }],
      [{ todoId: 4, targetStatus: 'done' }],
    ])

    // 被拖元素 id 非法、目标列状态缺失或非法时不产生事件
    exposed.finishMove({ item: todoElement('invalid'), to: columnElement('pending') })
    exposed.finishMove({ item: todoElement('0'), to: columnElement('pending') })
    exposed.finishMove({ item: todoElement('1'), to: columnElement('invalid') })
    exposed.finishMove({ item: todoElement('1'), to: columnElement() })
    expect(wrapper.emitted('dragEnd')).toHaveLength(3)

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
  it('空列连续拉取空页直至出现可见项或游标耗尽', async () => {
    const visible = at(copyTodoFixtures(), 0)
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
        status: 'pending',
        items: [],
        hasMore: true,
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
      global: { stubs: { VInfiniteScroll: true } },
    })
    const pages: Todo[][] = [[], [visible]]
    const loadMore = vi.fn(async () => {
      const items = pages.shift() ?? []
      await wrapper.setProps({ items, hasMore: pages.length > 0 })
    })
    await wrapper.setProps({ loadMore })
    const done = vi.fn()
    const exposed = wrapper.vm as unknown as {
      loadNext: (event: { done: (status: string) => void }) => Promise<void>
    }
    await exposed.loadNext({ done })
    expect(loadMore).toHaveBeenCalledTimes(2)
    expect(loadMore).toHaveBeenCalledWith('pending')
    expect(done).toHaveBeenCalledWith('empty')
    wrapper.unmount()
  })

  it('非空列只追加一页，并区分继续、完成、失败与加载中状态', async () => {
    const fixtures = copyTodoFixtures()
    const loadMore = vi.fn(() => Promise.resolve())
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
        status: 'in_progress',
        items: [at(fixtures, 1)],
        hasMore: true,
        loadMore,
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
      global: { stubs: { VInfiniteScroll: true } },
    })
    const exposed = wrapper.vm as unknown as {
      loadNext: (event: { done: (status: string) => void }) => Promise<void>
    }
    const ok = vi.fn()
    await exposed.loadNext({ done: ok })
    expect(loadMore).toHaveBeenCalledTimes(1)
    expect(ok).toHaveBeenCalledWith('ok')

    await wrapper.setProps({ hasMore: false })
    const empty = vi.fn()
    await exposed.loadNext({ done: empty })
    expect(empty).toHaveBeenCalledWith('empty')
    expect(loadMore).toHaveBeenCalledTimes(1)

    loadMore.mockRejectedValueOnce(new Error('续页失败'))
    await wrapper.setProps({ hasMore: true })
    const failed = vi.fn()
    await exposed.loadNext({ done: failed })
    expect(failed).toHaveBeenCalledWith('error')

    await wrapper.setProps({ loadingMore: true })
    const loading = vi.fn()
    await exposed.loadNext({ done: loading })
    expect(loading).toHaveBeenCalledWith('loading')
    expect(loadMore).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('续页失败时无限滚动渲染错误插槽的重试按钮', () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
        status: 'done',
        items: [],
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
      global: {
        stubs: {
          VInfiniteScroll: {
            template: '<div><slot /><slot name="error" :props="{ onClick: () => {} }" /></div>',
          },
        },
      },
    })
    const retry = wrapper.find('[data-test="todo-load-more-retry-done"]')
    expect(retry.exists()).toBe(true)
    expect(retry.text()).toBe('重试')
    wrapper.unmount()
  })

  it('列重新变为空且仍有续页时重建无限滚动探测点', async () => {
    const wrapper = mount(TodoBoardColumn, {
      props: {
        ...paginationProps,
        status: 'done',
        items: [at(copyTodoFixtures(), 2)],
        loadingMore: true,
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
    })
    const previousKey = wrapper.findComponent(VInfiniteScroll).vm.$.vnode.key
    await wrapper.setProps({ items: [], hasMore: true })
    expect(wrapper.findComponent(VInfiniteScroll).vm.$.vnode.key).not.toBe(previousKey)
    expect(wrapper.find('[data-test="todo-scroll-done"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('TodoBoardView', () => {
  it('跨列拖入非空目标列时转发目标列完整顺序', async () => {
    const todos = copyTodoFixtures().filter((todo) => todo.parent_id === null)
    const hasMore = vi.fn((status: string) => status === 'pending')
    const loadMore = vi.fn(() => Promise.resolve())
    const loadingMore = { pending: false, in_progress: true, done: false }
    const wrapper = mount(TodoBoardView, {
      props: {
        todos,
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
        hasMore,
        loadMore,
        loadingMore,
      },
    })
    const exposed = wrapper.vm as unknown as {
      updateColumn: (status: TodoStatus, items: typeof todos) => void
      onDragEnd: (payload: { todoId: number; targetStatus: TodoStatus }) => void
    }

    // 目标列已同步为 [id3, id1]：父组件据此组装顺序，不再依赖源列数据
    exposed.updateColumn('done', [at(todos, 2), at(todos, 0)])
    await nextTick()
    exposed.onDragEnd({ todoId: 1, targetStatus: 'done' })
    expect(wrapper.emitted('move')?.[0]).toEqual([
      { todoId: 1, targetStatus: 'done', orderedIds: [3, 1] },
    ])

    // 防御兜底：目标列数据缺项时把被拖项补到末尾
    exposed.updateColumn('pending', [at(todos, 3)])
    await nextTick()
    exposed.onDragEnd({ todoId: 2, targetStatus: 'pending' })
    expect(wrapper.emitted('move')?.[1]).toEqual([
      { todoId: 2, targetStatus: 'pending', orderedIds: [4, 2] },
    ])

    const columns = wrapper.findAllComponents(TodoBoardColumn)
    expect(columns[0]?.props('hasMore')).toBe(true)
    expect(columns[1]?.props('hasMore')).toBe(false)
    expect(columns[1]?.props('loadingMore')).toBe(true)
    expect(columns[2]?.props('loadMore')).toBe(loadMore)

    // 子列（源列）只发精简 payload，顺序由父组件用目标列数据补齐
    exposed.updateColumn('pending', [at(todos, 3), at(todos, 1)])
    await nextTick()
    columns[1]?.vm.$emit('dragEnd', { todoId: 2, targetStatus: 'pending' })
    expect(wrapper.emitted('move')?.[2]).toEqual([
      { todoId: 2, targetStatus: 'pending', orderedIds: [4, 2] },
    ])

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
      props: {
        todos: [],
        ...paginationProps,
        hasMore: () => false,
        loadingMore: { pending: false, in_progress: false, done: false },
        pendingIds: new Set<string>(),
        subtasksOf: () => [],
      },
    })
    expect(wrapper.find('.todo-board-view-mobile').exists()).toBe(true)
    expect(wrapper.findAllComponents(TodoBoardColumn)).toHaveLength(3)
    wrapper.unmount()
  })
})
