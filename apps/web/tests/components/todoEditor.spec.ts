import { flushPromises, mount } from '@vue/test-utils'
import { computed, nextTick } from 'vue'
import {
  VAutocomplete,
  VCard,
  VCheckboxBtn,
  VChip,
  VDialog,
  VSelect,
  VTextarea,
  VTooltip,
} from 'vuetify/components'
import { VueDraggable } from 'vue-draggable-plus'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TodoInput } from '@/api/todos'
import SubtaskList from '@/components/todos/SubtaskList.vue'
import TodoEditPanel from '@/components/todos/TodoEditPanel.vue'
import type { TodoReschedulePreset } from '@/utils/todos'

import { tagFixtures } from '../fixtures/entities'
import { copyTodoFixtures } from '../fixtures/todos'
import { at, required } from '../utils/data'
beforeEach(() => {
  void allure.epic('待办')
  void allure.feature('components/TodoEditor')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false, height: 900 }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({
      smAndDown: computed(() => display.smAndDown),
      height: computed(() => display.height),
    }),
  }
})

function setInput(selector: string, value: string): void {
  const element = document.querySelector(selector)
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    throw new Error(`找不到输入框：${selector}`)
  }
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

function localTime(value: string): string {
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(11, 19)
}

function localDateParts(value: string | null | undefined): number[] {
  const date = new Date(value ?? '')
  return [date.getFullYear(), date.getMonth(), date.getDate()]
}

async function click(selector: string): Promise<void> {
  const element = document.querySelector(selector)
  if (!(element instanceof HTMLElement)) {
    throw new Error(`找不到元素：${selector}`)
  }
  element.click()
  await flushPromises()
}

async function clickByLabel(label: string): Promise<void> {
  const element = [...document.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === label,
  )
  if (element === undefined) {
    throw new Error(`找不到按钮：${label}`)
  }
  element.click()
  await flushPromises()
}

async function clickByText(text: string): Promise<void> {
  const element = [...document.querySelectorAll('button')].find(
    (button) => button.textContent.trim() === text,
  )
  if (element === undefined) {
    throw new Error(`找不到按钮：${text}`)
  }
  element.click()
  await flushPromises()
}

beforeEach(() => {
  display.smAndDown = false
  display.height = 900
  document.body.innerHTML = ''
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TodoEditPanel', () => {
  it('校验标题并提交状态、优先级、改期、标签与描述完整载荷', async () => {
    const todo = { ...at(copyTodoFixtures(), 0), title: '' }
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo,
        tags: [...tagFixtures],
        pendingIds: new Set<string>(),
        siblings: [todo],
        subtasks: [],
      },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { submit: () => void }
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('请输入待办标题。')
    expect(wrapper.emitted('save')).toBeUndefined()

    const description = wrapper.findComponent(VTextarea)
    expect(description.props('autoGrow')).toBe(true)
    expect(description.props('rows')).toBe(3)
    expect(description.props('maxHeight')).toBe(315)
    setInput('[data-test="todo-edit-title"] input', '  新待办  ')
    setInput('[data-test="todo-edit-description"] textarea', '  新描述  ')
    const selects = wrapper.findAllComponents(VSelect)
    selects[0]?.vm.$emit('update:modelValue', 'in_progress')
    selects[1]?.vm.$emit('update:modelValue', 'high')
    wrapper.findComponent(VAutocomplete).vm.$emit('update:modelValue', [1, 2])
    setInput('[data-test="todo-edit-due-at"] input', '2026-11-30T09:30')
    expect(
      document.querySelector<HTMLInputElement>('[data-test="todo-edit-due-at"] input')?.type,
    ).toBe('datetime-local')
    await nextTick()
    exposed.submit()

    expect(wrapper.emitted('save')).toEqual([
      [
        1,
        {
          title: '新待办',
          description: '新描述',
          status: 'in_progress',
          priority: 'high',
          starts_at: null,
          due_at: new Date('2026-11-30T09:30').toISOString(),
          rrule: '',
          parent_id: null,
          tag_ids: [1, 2],
        },
      ],
    ])
    wrapper.unmount()
  })

  it('提供非拖拽上移、下移、快捷改期和清除截止时间', () => {
    const todos = copyTodoFixtures()
    const first = at(todos, 0)
    const fourth = at(todos, 3)
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo: first,
        tags: [],
        pendingIds: new Set<string>(),
        siblings: [first, fourth],
        subtasks: [],
      },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as {
      move: (direction: -1 | 1) => void
      setDueIn: (days: number) => void
      clearDue: () => void
    }
    exposed.move(1)
    exposed.move(-1)
    exposed.setDueIn(1)
    exposed.setDueIn(7)
    exposed.clearDue()

    expect(wrapper.emitted('reorder')).toEqual([
      [{ todoId: 1, targetStatus: 'pending', orderedIds: [4, 1] }],
    ])
    expect(wrapper.emitted('reschedule')).toEqual([
      [1, expect.any(String)],
      [1, expect.any(String)],
      [1, null],
    ])
    wrapper.unmount()
  })

  it('子任务兄弟状态混合时仍按当前待办状态提交整表顺序', () => {
    const todos = copyTodoFixtures()
    const done = at(todos, 4)
    const pending = at(todos, 5)
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo: pending,
        tags: [],
        pendingIds: new Set<string>(),
        siblings: [done, pending],
        subtasks: [],
      },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { move: (direction: -1 | 1) => void }
    exposed.move(-1)

    // 兄弟列表按全局位置含 done 与 pending，事件只描述 UI 顺序，
    // 具体状态分组由视图层拆分提交。
    expect(wrapper.emitted('reorder')).toEqual([
      [{ todoId: 12, targetStatus: 'pending', orderedIds: [12, 11] }],
    ])
    wrapper.unmount()
  })

  it('每周使用折叠多选生成 RRULE，切回单次后清空重复字段', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 29, 12, 0, 0))
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo: null, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { submit: () => void }
    setInput('[data-test="todo-edit-title"] input', '每周晨练')
    await click('[data-test="todo-task-kind-repeating"]')
    const startInput = document.querySelector<HTMLInputElement>(
      '[data-test="todo-edit-starts-at"] input',
    )
    const endInput = document.querySelector<HTMLInputElement>(
      '[data-test="todo-edit-due-at"] input',
    )
    expect(startInput?.type).toBe('time')
    expect(endInput?.type).toBe('time')
    setInput('[data-test="todo-edit-starts-at"] input', '08:09:10')
    setInput('[data-test="todo-edit-due-at"] input', '09:10:11')
    const frequency = required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-frequency'),
      '重复频率',
    )
    frequency.vm.$emit('update:modelValue', 'WEEKLY')
    await nextTick()
    expect(document.querySelector('[data-test="todo-recurrence-interval"]')).toBeNull()
    const weekdays = required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-weekdays'),
      '每周日期',
    )
    expect(weekdays.props('multiple')).toBe(true)
    weekdays.vm.$emit('update:modelValue', ['FR', 'MO', 'WE', 'TH'])
    await nextTick()
    const visibleChips = wrapper
      .findAllComponents(VChip)
      .filter((chip) => chip.attributes('data-test') === 'collapsed-chips-select-chip')
    expect(visibleChips).toHaveLength(3)
    expect(visibleChips.map((chip) => chip.text())).toEqual(['周一', '周三', '周四'])
    const overflow = document.querySelector('[data-test="collapsed-chips-select-overflow"]')
    expect(overflow?.textContent.trim()).toBe('+1')
    expect(overflow?.getAttribute('aria-label')).toBe('另有 1 个已选')
    expect(overflow?.getAttribute('tabindex')).toBe('0')
    // 前 3 项已以 chip 形式展示，tooltip 只补充被折叠隐藏的尾部
    expect(required(wrapper.findAllComponents(VTooltip)[0], '每周折叠提示').props('text')).toBe(
      '周五',
    )
    exposed.submit()

    expect(wrapper.emitted('save')?.[0]).toEqual([
      null,
      expect.objectContaining({
        starts_at: new Date(2026, 10, 30, 8, 9, 10).toISOString(),
        due_at: new Date(2026, 10, 30, 9, 10, 11).toISOString(),
        rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,TH,FR',
      }),
    ])
    await click('[data-test="todo-task-kind-single"]')
    exposed.submit()
    expect(wrapper.emitted('save')?.[1]?.[1]).toMatchObject({
      starts_at: null,
      due_at: null,
      rrule: '',
    })
    wrapper.unmount()
  })

  it('每月使用折叠多选，跨天结束时间保存为次日且忽略间隔', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 29, 12, 0, 0))
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo: null, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { submit: () => void }
    setInput('[data-test="todo-edit-title"] input', '每月账单')
    await click('[data-test="todo-task-kind-repeating"]')
    setInput('[data-test="todo-edit-starts-at"] input', '23:00:00')
    setInput('[data-test="todo-edit-due-at"] input', '01:00:00')
    setInput('[data-test="todo-recurrence-interval"] input', '2')
    const frequency = required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-frequency'),
      '重复频率',
    )
    frequency.vm.$emit('update:modelValue', 'MONTHLY')
    await nextTick()
    expect(document.querySelector('[data-test="todo-recurrence-interval"]')).toBeNull()
    const monthDays = required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-month-days'),
      '每月日期',
    )
    expect(monthDays.props('multiple')).toBe(true)
    monthDays.vm.$emit('update:modelValue', [15, 1, 20, 31, 5])
    await nextTick()
    expect(
      wrapper
        .findAllComponents(VChip)
        .filter((chip) => chip.attributes('data-test') === 'collapsed-chips-select-chip'),
    ).toHaveLength(3)
    expect(
      document.querySelector('[data-test="collapsed-chips-select-overflow"]')?.textContent.trim(),
    ).toBe('+2')
    // 前 3 项已以 chip 形式展示，tooltip 只补充被折叠隐藏的尾部
    expect(required(wrapper.findAllComponents(VTooltip)[0], '每月折叠提示').props('text')).toBe(
      '20 号、31 号',
    )
    exposed.submit()

    expect(wrapper.emitted('save')?.[0]?.[1]).toMatchObject({
      starts_at: new Date(2026, 11, 1, 23, 0, 0).toISOString(),
      due_at: new Date(2026, 11, 2, 1, 0, 0).toISOString(),
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=1,5,15,20,31',
    })
    wrapper.unmount()
  })

  it('回显已有 RRULE 的频率、时分秒和选中日期，忽略每月间隔且不提供手写规则输入', () => {
    const todo = {
      ...at(copyTodoFixtures(), 0),
      starts_at: '2026-12-01T08:09:10Z',
      due_at: '2026-12-01T09:10:11Z',
      rrule: 'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=15,1',
    }
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const frequency = required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-frequency'),
      '重复频率',
    )
    const monthDays = required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-month-days'),
      '每月日期',
    )
    expect(frequency.props('modelValue')).toBe('MONTHLY')
    expect(monthDays.props('modelValue')).toEqual([1, 15])
    expect(document.querySelector('[data-test="todo-recurrence-interval"]')).toBeNull()
    expect(document.querySelector('[name="rrule"], [data-test="todo-edit-rrule"]')).toBeNull()
    expect(
      [
        ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
      ].some((input) => input.value.includes('FREQ=')),
    ).toBe(false)
    const startInput = document.querySelector<HTMLInputElement>(
      '[data-test="todo-edit-starts-at"] input',
    )
    const endInput = document.querySelector<HTMLInputElement>(
      '[data-test="todo-edit-due-at"] input',
    )
    expect(startInput?.value).toBe(localTime(todo.starts_at))
    expect(endInput?.value).toBe(localTime(todo.due_at))
    expect(startInput?.type).toBe('time')
    expect(endInput?.type).toBe('time')
    expect(startInput?.step).toBe('1')
    expect(endInput?.step).toBe('1')
    expect(document.body.textContent).toContain('重复任务按时间段重复，日期由频率决定。')
    wrapper.unmount()
  })

  it('重复任务缺少起止时间时回显空时间输入', () => {
    const todo = {
      ...at(copyTodoFixtures(), 0),
      starts_at: null,
      due_at: null,
      rrule: 'FREQ=DAILY;INTERVAL=1',
    }
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    expect(
      document.querySelector<HTMLInputElement>('[data-test="todo-edit-starts-at"] input')?.value,
    ).toBe('')
    expect(
      document.querySelector<HTMLInputElement>('[data-test="todo-edit-due-at"] input')?.value,
    ).toBe('')
    expect(document.querySelector('[data-test="todo-recurrence-fields"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('重复任务拦截缺失时间、非法每天间隔与空多选', async () => {
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo: null, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { submit: () => void }
    setInput('[data-test="todo-edit-title"] input', '校验重复规则')
    await click('[data-test="todo-task-kind-repeating"]')
    expect(document.querySelector('[data-test="todo-recurrence-interval"]')).not.toBeNull()
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('请选择重复任务的开始和结束时间。')

    setInput('[data-test="todo-edit-starts-at"] input', '10:00:00')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('请选择重复任务的开始和结束时间。')
    setInput('[data-test="todo-edit-due-at"] input', '09:00:00')
    setInput('[data-test="todo-recurrence-interval"] input', '0')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('重复间隔需为 1 至 999 的整数。')

    setInput('[data-test="todo-recurrence-interval"] input', '1.5')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('重复间隔需为 1 至 999 的整数。')
    setInput('[data-test="todo-recurrence-interval"] input', '1000')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('重复间隔需为 1 至 999 的整数。')

    setInput('[data-test="todo-recurrence-interval"] input', '1')
    const frequency = required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-frequency'),
      '重复频率',
    )
    frequency.vm.$emit('update:modelValue', 'WEEKLY')
    await nextTick()
    required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-weekdays'),
      '每周日期',
    ).vm.$emit('update:modelValue', [])
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('请至少选择一个星期。')

    frequency.vm.$emit('update:modelValue', 'MONTHLY')
    await nextTick()
    required(
      wrapper
        .findAllComponents(VSelect)
        .find((field) => field.attributes('data-test') === 'todo-recurrence-month-days'),
      '每月日期',
    ).vm.$emit('update:modelValue', [])
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('请至少选择一个日期。')
    expect(wrapper.emitted('save')).toBeUndefined()
    wrapper.unmount()
  })

  it('快捷改期预设设置确定的本地日期并保留时分秒', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 25, 9, 8, 7, 456))
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo: at(copyTodoFixtures(), 0),
        tags: [],
        pendingIds: new Set<string>(),
      },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as {
      setDuePreset: (preset: TodoReschedulePreset) => void
    }
    const presets: TodoReschedulePreset[] = [
      'today',
      'tomorrow',
      'dayAfterTomorrow',
      'nextMonday',
      'nextMonth',
    ]
    presets.forEach((preset) => {
      exposed.setDuePreset(preset)
    })
    const expectedDates = [
      new Date(2026, 10, 25, 9, 8, 7, 456),
      new Date(2026, 10, 26, 9, 8, 7, 456),
      new Date(2026, 10, 27, 9, 8, 7, 456),
      new Date(2026, 10, 30, 9, 8, 7, 456),
      new Date(2026, 11, 1, 9, 8, 7, 456),
    ]
    expect(wrapper.emitted('reschedule')).toEqual(
      expectedDates.map((date) => [1, date.toISOString()]),
    )
    await nextTick()
    expect(
      document.querySelector<HTMLInputElement>('[data-test="todo-edit-due-at"] input')?.value,
    ).toBe('2026-12-01T09:08:07')
    expect(document.querySelector('[data-test="todo-recurrence-preset-daily"]')).toBeNull()
    wrapper.unmount()
  })

  it('重复任务快捷预设保持时间段，清除规则后回到单次任务', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 29, 12, 0, 0))
    const todo = {
      ...at(copyTodoFixtures(), 0),
      starts_at: '2026-12-01T08:09:10Z',
      due_at: '2026-12-01T09:10:11Z',
      rrule: 'FREQ=WEEKLY;BYDAY=SA,SU',
    }
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo,
        tags: [],
        pendingIds: new Set<string>(),
        siblings: [todo],
      },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { submit: () => void }
    const initialStart = document.querySelector<HTMLInputElement>(
      '[data-test="todo-edit-starts-at"] input',
    )?.value
    const initialEnd = document.querySelector<HTMLInputElement>(
      '[data-test="todo-edit-due-at"] input',
    )?.value
    expect(document.querySelector('[data-test="todo-reschedule-today"]')).toBeNull()
    expect(document.body.textContent).toContain('重复规则快捷设置')

    const presets = [
      ['todo-recurrence-preset-daily', 'FREQ=DAILY;INTERVAL=1'],
      ['todo-recurrence-preset-weekly-monday', 'FREQ=WEEKLY;BYDAY=MO'],
      ['todo-recurrence-preset-weekly-friday', 'FREQ=WEEKLY;BYDAY=FR'],
      ['todo-recurrence-preset-weekdays', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'],
      ['todo-recurrence-preset-month-1', 'FREQ=MONTHLY;BYMONTHDAY=1'],
    ] as const
    for (const [testId, rrule] of presets) {
      await click(`[data-test="${testId}"]`)
      expect(
        document.querySelector<HTMLInputElement>('[data-test="todo-edit-starts-at"] input')?.value,
      ).toBe(initialStart)
      expect(
        document.querySelector<HTMLInputElement>('[data-test="todo-edit-due-at"] input')?.value,
      ).toBe(initialEnd)
      exposed.submit()
      await nextTick()
      expect(wrapper.emitted('save')?.at(-1)?.[1]).toMatchObject({ rrule })
    }
    const saves: [number | null, TodoInput][] = wrapper.emitted('save') ?? []
    const expectedDates = [
      [2026, 10, 29],
      [2026, 10, 30],
      [2026, 11, 4],
      [2026, 10, 30],
      [2026, 11, 1],
    ]
    expect(saves.map(([, input]) => localDateParts(input.starts_at))).toEqual(expectedDates)
    expect(saves.map(([, input]) => localDateParts(input.due_at))).toEqual(expectedDates)
    expect(
      [...document.querySelectorAll('button')].some(
        (button) => button.getAttribute('aria-label') === '上移当前待办',
      ),
    ).toBe(true)

    await click('[data-test="todo-recurrence-clear"]')
    expect(document.querySelector('[data-test="todo-reschedule-today"]')).not.toBeNull()
    expect(document.querySelector('[data-test="todo-recurrence-preset-daily"]')).toBeNull()
    exposed.submit()
    expect(wrapper.emitted('save')?.at(-1)?.[1]).toMatchObject({
      starts_at: null,
      due_at: null,
      rrule: '',
    })
    expect(wrapper.emitted('reschedule')).toBeUndefined()
    wrapper.unmount()
  })

  it('新建使用列默认状态，保存中禁止重复提交和关闭', async () => {
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo: null,
        defaultStatus: 'in_progress' as const,
        tags: [],
        pendingIds: new Set<string>(),
      },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { submit: () => void; requestClose: () => void }
    setInput('[data-test="todo-edit-title"] input', '列内新建')
    await nextTick()
    exposed.submit()
    expect(wrapper.emitted('save')?.[0]?.[0]).toBeNull()
    expect(wrapper.emitted('save')?.[0]?.[1]).toMatchObject({ status: 'in_progress' })

    await wrapper.setProps({ saving: true })
    exposed.submit()
    exposed.requestClose()
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.findComponent(VDialog).props('persistent')).toBe(true)
    wrapper.unmount()
  })

  it('删除需二次确认，关闭同步可见性', async () => {
    const todo = at(copyTodoFixtures(), 0)
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    await click('[data-test="todo-delete"]')
    await click('[data-test="todo-delete-confirm"]')
    expect(wrapper.emitted('remove')).toEqual([[1]])
    const exposed = wrapper.vm as unknown as { requestClose: () => void }
    exposed.requestClose()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('未保存关闭需确认，可继续编辑或明确放弃', async () => {
    const todo = at(copyTodoFixtures(), 0)
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as {
      requestClose: () => void
      cancelDiscard: () => void
      confirmDiscard: () => void
      isDirty: boolean
    }

    exposed.requestClose()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    setInput('[data-test="todo-edit-title"] input', '未保存标题')
    await nextTick()
    expect(exposed.isDirty).toBe(true)
    exposed.requestClose()
    await nextTick()
    expect(document.body.textContent).toContain('放弃未保存的修改？')
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

    exposed.cancelDiscard()
    await nextTick()
    expect(wrapper.findAllComponents(VDialog)[2]?.props('modelValue')).toBe(false)
    const discard = wrapper.findAllComponents(VDialog)[2]
    discard?.vm.$emit('update:modelValue', true)
    await nextTick()
    expect(discard?.props('modelValue')).toBe(true)
    discard?.vm.$emit('update:modelValue', false)
    expect(
      document.querySelector<HTMLInputElement>('[data-test="todo-edit-title"] input')?.value,
    ).toBe('未保存标题')
    exposed.requestClose()
    exposed.confirmDiscard()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false], [false]])
    wrapper.unmount()
  })

  it('非法日期回退空值，提交时不带截止时间', () => {
    const todo = { ...at(copyTodoFixtures(), 0), due_at: '无法解析', rrule: '' }
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as {
      submit: () => void
      toIso: (value: string) => string | null
      toLocalInput: (value: string | null) => string
      toLocalTimeInput: (value: string | null) => string
      toLocalTimeIso: (value: string) => string | null
    }
    expect(exposed.toLocalInput('非法')).toBe('')
    expect(exposed.toLocalInput(null)).toBe('')
    expect(exposed.toLocalTimeInput('非法')).toBe('')
    expect(exposed.toLocalTimeInput(null)).toBe('')
    expect(exposed.toIso('非法')).toBeNull()
    expect(exposed.toIso('')).toBeNull()
    expect(exposed.toLocalTimeIso('非法')).toBeNull()
    expect(exposed.toLocalTimeIso('25:00:00')).toBeNull()
    expect(exposed.toLocalTimeIso('12:60:00')).toBeNull()
    expect(exposed.toLocalTimeIso('12:00:60')).toBeNull()
    exposed.submit()
    expect(wrapper.emitted('save')?.[0]?.[1]).toMatchObject({ due_at: null })
    wrapper.unmount()
  })

  it('保存中不发出改期、排序与关闭请求', async () => {
    const todo = at(copyTodoFixtures(), 0)
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo,
        tags: [],
        pendingIds: new Set<string>(),
        saving: true,
        siblings: [todo],
      },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as {
      clearDue: () => void
      move: (direction: -1 | 1) => void
      requestClose: () => void
      setDueIn: (days: number) => void
    }
    exposed.setDueIn(1)
    exposed.clearDue()
    exposed.move(1)
    exposed.requestClose()
    await wrapper.setProps({ modelValue: false })
    expect(wrapper.emitted('reschedule')).toBeUndefined()
    expect(wrapper.emitted('reorder')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    wrapper.unmount()
  })

  it('新建态没有同级排序基准', () => {
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo: null, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const exposed = wrapper.vm as unknown as { move: (direction: -1 | 1) => void }
    exposed.move(1)
    expect(wrapper.emitted('reorder')).toBeUndefined()
    wrapper.unmount()
  })

  it('模板中的快捷改期、同级排序与子任务事件按接线转发', async () => {
    const todos = copyTodoFixtures()
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo: at(todos, 1),
        tags: [],
        pendingIds: new Set<string>(),
        siblings: [at(todos, 0), at(todos, 1), at(todos, 3)],
        subtasks: todos.filter((item) => item.parent_id === 1),
      },
      attachTo: document.body,
    })
    await click('[data-test="todo-reschedule-today"]')
    await click('[data-test="todo-reschedule-tomorrow"]')
    await click('[data-test="todo-reschedule-day-after-tomorrow"]')
    await click('[data-test="todo-reschedule-next-monday"]')
    await click('[data-test="todo-reschedule-next-month"]')
    await clickByText('清除截止时间')
    await clickByLabel('上移当前待办')
    await clickByLabel('下移当前待办')
    expect(wrapper.emitted('reschedule')).toHaveLength(6)
    expect(wrapper.emitted('reorder')).toEqual([
      [{ todoId: 2, targetStatus: 'in_progress', orderedIds: [2, 1, 4] }],
      [{ todoId: 2, targetStatus: 'in_progress', orderedIds: [1, 4, 2] }],
    ])

    const subtasks = wrapper.findComponent(SubtaskList)
    subtasks.vm.$emit('create', 1, '新步骤')
    subtasks.vm.$emit('status', 11, 'done')
    subtasks.vm.$emit('reorder', 1, [11, 12])
    subtasks.vm.$emit('remove', 12)
    expect(wrapper.emitted('subtaskCreate')).toEqual([[1, '新步骤']])
    expect(wrapper.emitted('subtaskStatus')).toEqual([[11, 'done']])
    expect(wrapper.emitted('subtaskReorder')).toEqual([[1, [11, 12]]])
    expect(wrapper.emitted('subtaskRemove')).toEqual([[12]])
    wrapper.unmount()
  })

  it('删除确认可取消，空待办确认不发出删除', async () => {
    const wrapper = mount(TodoEditPanel, {
      props: { modelValue: true, todo: null, tags: [], pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const dialogs = wrapper.findAllComponents(VDialog)
    dialogs[1]?.vm.$emit('update:modelValue', true)
    await flushPromises()
    await click('[data-test="todo-delete-cancel"]')
    expect(dialogs[1]?.props('modelValue')).toBe(false)

    dialogs[1]?.vm.$emit('update:modelValue', true)
    await flushPromises()
    await click('[data-test="todo-delete-confirm"]')
    expect(wrapper.emitted('remove')).toBeUndefined()
    wrapper.unmount()
  })

  it('窄屏使用全屏对话框与无圆角卡片', () => {
    display.smAndDown = true
    const wrapper = mount(TodoEditPanel, {
      props: {
        modelValue: true,
        todo: at(copyTodoFixtures(), 0),
        tags: [],
        pendingIds: new Set<string>(),
      },
    })
    expect(wrapper.findComponent(VDialog).props('fullscreen')).toBe(true)
    expect(wrapper.findComponent(VCard).props('rounded')).toBe('0')
    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})

describe('SubtaskList', () => {
  it('新增、勾选、排序和删除发出可读名称与正确载荷', async () => {
    const todos = copyTodoFixtures()
    const subtasks = todos.filter((todo) => todo.parent_id === 1)
    const wrapper = mount(SubtaskList, {
      props: { parentId: 1, subtasks, pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    expect(wrapper.text()).toContain('子任务 1 / 2')
    setInput('[data-test="subtask-title"] input', '  新步骤  ')
    await nextTick()
    await click('[data-test="subtask-add"]')
    expect(wrapper.emitted('create')).toEqual([[1, '新步骤']])

    const checkboxes = wrapper.findAllComponents(VCheckboxBtn)
    checkboxes[1]?.vm.$emit('update:modelValue', true)
    checkboxes[1]?.vm.$emit('update:modelValue', false)
    expect(wrapper.emitted('status')).toEqual([
      [12, 'done'],
      [12, 'pending'],
    ])
    const exposed = wrapper.vm as unknown as { move: (index: number, direction: -1 | 1) => void }
    exposed.move(0, 1)
    expect(wrapper.emitted('reorder')).toEqual([[1, [12, 11]]])
    const remove = required(
      wrapper
        .findAll('button')
        .find((button) => button.attributes('aria-label') === '删除子任务“采购鸡蛋”'),
      '删除子任务按钮',
    )
    await remove.trigger('click')
    expect(wrapper.emitted('remove')).toEqual([[12]])
    wrapper.unmount()
  })

  it('空态、空输入和禁用态不会新增或重排', () => {
    const wrapper = mount(SubtaskList, {
      props: {
        parentId: 1,
        subtasks: [],
        pendingIds: new Set(['create']),
        disabled: true,
      },
    })
    const exposed = wrapper.vm as unknown as {
      add: () => void
      move: (index: number, direction: -1 | 1) => void
    }
    expect(wrapper.text()).toContain('还没有子任务')
    exposed.add()
    exposed.move(0, 1)
    expect(wrapper.emitted('create')).toBeUndefined()
    expect(wrapper.emitted('reorder')).toBeUndefined()
    wrapper.unmount()
  })

  it('上移下移按钮与拖拽写回顺序', async () => {
    const subtasks = copyTodoFixtures().filter((todo) => todo.parent_id === 1)
    const wrapper = mount(SubtaskList, {
      props: { parentId: 1, subtasks, pendingIds: new Set<string>() },
      attachTo: document.body,
    })
    const down = required(
      wrapper
        .findAll('button')
        .find((button) => button.attributes('aria-label') === '下移子任务“采购牛奶”'),
      '下移子任务按钮',
    )
    await down.trigger('click')
    const up = required(
      wrapper
        .findAll('button')
        .find((button) => button.attributes('aria-label') === '上移子任务“采购牛奶”'),
      '上移子任务按钮',
    )
    await up.trigger('click')
    expect(wrapper.emitted('reorder')).toEqual([
      [1, [12, 11]],
      [1, [11, 12]],
    ])

    const draggable = wrapper.findComponent(VueDraggable)
    draggable.vm.$emit('update:modelValue', [...subtasks].reverse())
    draggable.vm.$emit('end')
    await nextTick()
    expect(wrapper.emitted('reorder')?.at(-1)).toEqual([1, [12, 11]])
    wrapper.unmount()
  })
})
