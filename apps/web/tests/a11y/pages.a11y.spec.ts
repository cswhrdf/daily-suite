import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import type { TodoQuery } from '@/api/todos'
import CalendarMonthView from '@/components/calendar/CalendarMonthView.vue'
import CalendarView from '@/views/CalendarView.vue'
import LoginView from '@/views/LoginView.vue'
import TodosView from '@/views/TodosView.vue'

import { tagFixtures } from '../fixtures/entities'
import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
import { componentAxeOptions, expectNoA11yViolations } from './axe-helper'
import { toCalendarItems } from '@/utils/calendar'
import { todoTimeGroup } from '@/utils/todos'
beforeEach(() => {
  void allure.epic('可访问性')
  void allure.feature('a11y/pages')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  listTodos: vi.fn(),
  fetchEvents: vi.fn(),
  fetchTodoRange: vi.fn(),
  listTags: vi.fn(),
}))

vi.mock('@/api/todos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/todos')>()
  return {
    ...actual,
    listPage: mocks.listTodos,
    fetchRange: mocks.fetchTodoRange,
  }
})

vi.mock('@/api/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/events')>()
  return { ...actual, fetchRange: mocks.fetchEvents }
})

vi.mock('@/api/tags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/tags')>()
  return { ...actual, list: mocks.listTags }
})

async function testRouter(path: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', component: LoginView },
      { path: '/todos', component: TodosView },
      { path: '/calendar', component: CalendarView },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listTodos.mockImplementation((query?: TodoQuery) => {
    const results = copyTodoFixtures().filter(
      (todo) =>
        (query?.status === undefined || todo.status === query.status) &&
        (query?.group === undefined || todoTimeGroup(todo) === query.group),
    )
    return Promise.resolve({ count: results.length, next: null, previous: null, results })
  })
  mocks.fetchEvents.mockResolvedValue([])
  mocks.fetchTodoRange.mockResolvedValue([])
  mocks.listTags.mockResolvedValue(tagFixtures.map((tag) => ({ ...tag })))
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('其余页面可访问性', () => {
  it('登录页无 axe 违规', async () => {
    setActivePinia(createPinia())
    const router = await testRouter('/login')
    const wrapper = mount(LoginView, {
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()

    try {
      await expectNoA11yViolations(wrapper.element as Element, componentAxeOptions)
    } finally {
      wrapper.unmount()
    }
  })

  it('待办页无 axe 违规', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = await testRouter('/todos')
    const wrapper = mount(TodosView, {
      global: {
        plugins: [pinia, router],
        stubs: {
          TodoBoardView: {
            props: ['todos'],
            template: '<section aria-label="待办看板"><h2>待办事项</h2></section>',
          },
          TodoEditPanel: true,
        },
      },
      attachTo: document.body,
    })
    await flushPromises()

    try {
      await expectNoA11yViolations(wrapper.element as Element, componentAxeOptions)
    } finally {
      wrapper.unmount()
    }
  })

  it('日历页无 axe 违规', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = await testRouter('/calendar?view=month&date=2026-11-28')
    const wrapper = mount(CalendarView, {
      global: {
        plugins: [pinia, router],
        stubs: {
          CalendarMonthView: {
            template: '<section aria-label="月视图"><h2>月视图</h2></section>',
          },
          CalendarWeekView: true,
          CalendarDayView: true,
          CalendarSidebar: true,
          EventEditDialog: true,
          RescheduleConfirmDialog: true,
        },
      },
      attachTo: document.body,
    })
    await flushPromises()

    try {
      await expectNoA11yViolations(wrapper.element as Element, componentAxeOptions)
    } finally {
      wrapper.unmount()
    }
  })

  it('日历待办详情弹层无 axe 违规', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const todo = at(copyTodoFixtures(), 0)
    mocks.fetchTodoRange.mockResolvedValue([todo])
    const router = await testRouter('/calendar?view=month&date=2026-11-28')
    const wrapper = mount(CalendarView, {
      global: {
        plugins: [pinia, router],
        stubs: {
          CalendarMonthView: {
            emits: ['open'],
            template: '<section aria-label="月视图"><h2>月视图</h2></section>',
          },
          CalendarWeekView: true,
          CalendarDayView: true,
          CalendarSidebar: true,
          EventEditDialog: true,
          RescheduleConfirmDialog: true,
        },
      },
      attachTo: document.body,
    })
    await flushPromises()
    const item = toCalendarItems([], [todo], null)[0]
    if (item === undefined) {
      throw new Error('缺少待办投影')
    }

    wrapper.findComponent(CalendarMonthView).vm.$emit('open', item)
    await flushPromises()
    const dialog = document.querySelector('.v-overlay.v-dialog')
    if (!(dialog instanceof Element)) {
      throw new Error('缺少待办详情弹层')
    }
    try {
      // 弹层被 teleport 到 body，单独扫描弹层根节点。
      await expectNoA11yViolations(dialog, componentAxeOptions)
    } finally {
      wrapper.unmount()
    }
  })
})
