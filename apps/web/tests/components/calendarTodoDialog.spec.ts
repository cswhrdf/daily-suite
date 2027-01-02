import { flushPromises, mount } from '@vue/test-utils'
import { computed, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VDialog } from 'vuetify/components'

import type { Todo } from '@/api/todos'
import CalendarTodoDialog from '@/components/calendar/CalendarTodoDialog.vue'

import { copyTodoFixtures } from '../fixtures/todos'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('日程')
  void allure.feature('components/CalendarTodoDialog')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({
      smAndDown: computed(() => display.smAndDown),
      height: computed(() => 900),
    }),
  }
})

const base = at(copyTodoFixtures(), 0)

function todoAt(patch: Partial<Todo>): Todo {
  return { ...base, tags: base.tags.map((tag) => ({ ...tag })), ...patch }
}

function screenButton(dataTest: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`[data-test="${dataTest}"]`)
  if (button === null) {
    throw new Error(`找不到按钮：${dataTest}`)
  }
  return button
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 10, 28, 12, 0, 0))
  display.smAndDown = false
  document.body.innerHTML = ''
})

afterEach(() => {
  vi.useRealTimers()
})

describe('CalendarTodoDialog', () => {
  it('展示逾期待办的字段、多行描述与子任务摘要，并转发完成、跳转与关闭', async () => {
    const todo = todoAt({
      id: 21,
      title: '缴纳逾期账单',
      description: '核对账单\r\n第二行',
      status: 'pending',
      priority: 'medium',
      due_at: new Date(2026, 10, 27, 9, 0).toISOString(),
      completed_at: null,
    })
    const wrapper = mount(CalendarTodoDialog, {
      attachTo: document.body,
      props: {
        modelValue: true,
        subtasks: [
          todoAt({ id: 22, parent_id: 21, status: 'done' }),
          todoAt({ id: 23, parent_id: 21, status: 'pending' }),
        ],
        todo,
      },
    })
    await flushPromises()

    const text = document.body.textContent
    expect(text).toContain('待办详情')
    expect(text).toContain('缴纳逾期账单')
    expect(text).toContain('未开始')
    expect(text).toContain('已逾期')
    expect(text).toContain('中优先级')
    expect(text).toContain('家庭')
    expect(
      document.querySelector('[data-test="calendar-todo-dialog-description"]')?.textContent,
    ).toContain('核对账单\n第二行')
    expect(
      document.querySelector('[data-test="calendar-todo-dialog-subtasks"]')?.textContent,
    ).toContain('子任务 1 / 2')
    expect(document.querySelector('.calendar-todo-dialog-fields-mobile')).toBeNull()

    screenButton('calendar-todo-dialog-toggle').click()
    await nextTick()
    expect(wrapper.emitted('toggleStatus')).toEqual([[21, 'done']])

    screenButton('calendar-todo-dialog-open-todos').click()
    await nextTick()
    expect(wrapper.emitted('openInTodos')).toEqual([[21]])

    screenButton('calendar-todo-dialog-close').click()
    await nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

    // 遮罩或 Esc 触发的关闭事件同样透传给父级。
    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it('已完成待办展示完成时间与恢复按钮，无描述与标签时省略对应字段，移动端全屏', async () => {
    display.smAndDown = true
    const todo = todoAt({
      id: 31,
      title: '给绿植浇水',
      description: '   ',
      status: 'done',
      priority: 'low',
      due_at: null,
      tags: [],
      completed_at: new Date(2026, 10, 27, 10, 30).toISOString(),
    })
    const wrapper = mount(CalendarTodoDialog, {
      attachTo: document.body,
      props: { modelValue: true, todo },
    })
    await flushPromises()

    const text = document.body.textContent
    expect(text).toContain('已完成')
    expect(text).toContain('完成于')
    expect(text).toContain('低优先级')
    expect(text).not.toContain('已逾期')
    expect(document.querySelector('[data-test="calendar-todo-dialog-due"]')?.textContent).toBe('—')
    expect(document.querySelector('[data-test="calendar-todo-dialog-description"]')).toBeNull()
    expect(document.querySelector('[data-test="calendar-todo-dialog-subtasks"]')).toBeNull()
    expect(screenButton('calendar-todo-dialog-toggle').getAttribute('aria-label')).toContain(
      '恢复待办“给绿植浇水”',
    )
    expect(document.querySelector('.v-overlay.v-dialog')?.className).toContain(
      'v-dialog--fullscreen',
    )
    expect(document.querySelector('[data-test="calendar-todo-dialog"]')?.className).toContain(
      'rounded-0',
    )
    expect(document.querySelector('.calendar-todo-dialog-fields-mobile')).not.toBeNull()

    screenButton('calendar-todo-dialog-toggle').click()
    await nextTick()
    expect(wrapper.emitted('toggleStatus')).toEqual([[31, 'pending']])
    wrapper.unmount()
  })

  it('提交中禁用两个动作按钮并展示加载态，当天到期待办不追加逾期标记', async () => {
    const todo = todoAt({
      id: 41,
      description: '',
      status: 'pending',
      due_at: new Date(2026, 10, 28, 18, 0).toISOString(),
      tags: [],
      completed_at: null,
    })
    const wrapper = mount(CalendarTodoDialog, {
      attachTo: document.body,
      props: { modelValue: true, pending: true, todo },
    })
    await flushPromises()

    const text = document.body.textContent
    expect(text).toContain('未开始')
    expect(text).not.toContain('已逾期')
    expect(document.querySelector('[data-test="calendar-todo-dialog-due"]')?.textContent).not.toBe(
      '—',
    )
    expect(screenButton('calendar-todo-dialog-toggle').disabled).toBe(true)
    expect(screenButton('calendar-todo-dialog-open-todos').disabled).toBe(true)
    expect(screenButton('calendar-todo-dialog-toggle').className).toContain('v-btn--loading')
    wrapper.unmount()
  })
})
