import { flushPromises, mount } from '@vue/test-utils'
import { computed, nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VAutocomplete, VCard, VCheckbox, VDialog, VTextarea } from 'vuetify/components'

import EventEditDialog from '@/components/calendar/EventEditDialog.vue'
import RescheduleConfirmDialog from '@/components/calendar/RescheduleConfirmDialog.vue'
import type { EventReschedulePayload } from '@/types/calendar'

import { eventAt } from '../fixtures/events'
beforeEach(() => {
  void allure.epic('日程')
  void allure.feature('components/CalendarDialogs')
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

const payload: EventReschedulePayload = {
  id: 1,
  startsAt: '2026-11-29T09:00:00.000Z',
  endsAt: '2026-11-29T10:00:00.000Z',
  allDay: true,
  previousStartsAt: '2026-11-28T06:30:00.000Z',
  previousEndsAt: '2026-11-28T07:15:00.000Z',
  previousAllDay: false,
}

function setInput(selector: string, value: string): void {
  const input = document.querySelector(selector)
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) {
    throw new Error(`找不到输入框：${selector}`)
  }
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
  display.smAndDown = false
  display.height = 900
  document.body.innerHTML = ''
})

describe('RescheduleConfirmDialog', () => {
  it('confirm 与 cancel 都携带同一精确改期载荷，并展示互转确认', async () => {
    const wrapper = mount(RescheduleConfirmDialog, {
      props: { modelValue: true, payload },
      attachTo: document.body,
    })
    await flushPromises()
    expect(document.body.textContent).toContain('改期前')
    expect(document.body.textContent).toContain('改期后')
    expect(document.body.textContent).toContain('定时转换为全天')
    expect(document.querySelector('[data-test="reschedule-new-start"]')?.textContent).not.toBe('')

    const confirm = document.querySelector<HTMLButtonElement>('[data-test="reschedule-confirm"]')
    confirm?.click()
    await nextTick()
    expect(wrapper.emitted('confirm')).toEqual([[payload]])

    const cancel = document.querySelector<HTMLButtonElement>('[data-test="reschedule-cancel"]')
    cancel?.click()
    await nextTick()
    expect(wrapper.emitted('cancel')).toEqual([[payload]])
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it('空载荷和提交中状态不会误发 confirm', async () => {
    const wrapper = mount(RescheduleConfirmDialog, {
      props: { modelValue: true, payload: null },
    })
    const exposed = wrapper.vm as unknown as { confirm: () => void; cancel: () => void }
    exposed.cancel()
    expect(wrapper.emitted('cancel')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    exposed.confirm()
    expect(wrapper.emitted('confirm')).toBeUndefined()
    await wrapper.setProps({ payload, pending: true })
    exposed.confirm()
    expect(wrapper.emitted('confirm')).toBeUndefined()
    wrapper.unmount()
  })
})

describe('EventEditDialog', () => {
  it('标题和结束时间字段级校验阻止非法提交，修正后发送完整载荷', async () => {
    const wrapper = mount(EventEditDialog, {
      props: {
        modelValue: true,
        event: null,
        initialDate: '2026-11-28',
        tags: [],
      },
      attachTo: document.body,
    })
    await flushPromises()
    const exposed = wrapper.vm as unknown as { submit: () => void }
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('请输入日程标题。')
    expect(wrapper.emitted('save')).toBeUndefined()

    setInput('[data-test="event-edit-title"] input', '  家庭早餐  ')
    setInput('[data-test="event-edit-starts-at"] input', '2026-11-28T10:00')
    setInput('[data-test="event-edit-ends-at"] input', '2026-11-28T09:00')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('结束时间必须晚于开始时间。')
    expect(wrapper.emitted('save')).toBeUndefined()

    setInput('[data-test="event-edit-location"] input', '  家里  ')
    setInput('[data-test="event-edit-ends-at"] input', '2026-11-28T11:30')
    exposed.submit()
    expect(wrapper.emitted('save')).toEqual([
      [
        null,
        {
          title: '家庭早餐',
          description: '',
          location: '家里',
          starts_at: new Date('2026-11-28T10:00').toISOString(),
          ends_at: new Date('2026-11-28T11:30').toISOString(),
          all_day: false,
          tag_ids: [],
        },
      ],
    ])
    wrapper.unmount()
  })

  it('未保存关闭需确认，可继续编辑或明确放弃', async () => {
    const wrapper = mount(EventEditDialog, {
      props: {
        modelValue: true,
        event: eventAt(0),
        initialDate: '2026-11-28',
        tags: [],
      },
      attachTo: document.body,
    })
    await flushPromises()
    const exposed = wrapper.vm as unknown as {
      requestClose: () => void
      cancelDiscard: () => void
      confirmDiscard: () => void
      isDirty: boolean
    }

    exposed.requestClose()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    setInput('[data-test="event-edit-title"] input', '未保存标题')
    await nextTick()
    expect(exposed.isDirty).toBe(true)
    exposed.requestClose()
    await nextTick()
    expect(document.body.textContent).toContain('放弃未保存的修改？')
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

    const discard = wrapper.findAllComponents(VDialog)[2]
    discard?.vm.$emit('update:modelValue', false)
    await nextTick()
    expect(discard?.props('modelValue')).toBe(false)
    exposed.requestClose()
    await nextTick()

    exposed.cancelDiscard()
    await nextTick()
    expect(wrapper.findAllComponents(VDialog)[2]?.props('modelValue')).toBe(false)
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-title"] input')?.value,
    ).toBe('未保存标题')
    exposed.requestClose()
    exposed.confirmDiscard()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false], [false]])
    wrapper.unmount()
  })

  it('全天勾选、描述与标签输入均进入保存载荷', async () => {
    const wrapper = mount(EventEditDialog, {
      props: {
        modelValue: true,
        event: null,
        initialDate: '2026-11-28',
        tags: [
          {
            id: 1,
            name: '家庭',
            color: '#C2410C',
            created_at: '2026-11-01T00:00:00Z',
            updated_at: '2026-11-01T00:00:00Z',
          },
        ],
      },
      attachTo: document.body,
    })
    await flushPromises()
    const exposed = wrapper.vm as unknown as { submit: () => void }
    const description = wrapper.findComponent(VTextarea)
    expect(description.props('autoGrow')).toBe(true)
    expect(description.props('rows')).toBe(3)
    expect(description.props('maxHeight')).toBe(315)
    setInput('[data-test="event-edit-title"] input', '家庭聚餐')
    setInput('[data-test="event-edit-description"] textarea', '  自带甜点  ')
    wrapper.findComponent(VAutocomplete).vm.$emit('update:modelValue', [1])
    wrapper.findComponent(VCheckbox).vm.$emit('update:modelValue', true)
    await nextTick()
    exposed.submit()

    expect(wrapper.emitted('save')).toEqual([
      [
        null,
        {
          title: '家庭聚餐',
          description: '自带甜点',
          location: '',
          starts_at: new Date('2026-11-28T00:00:00').toISOString(),
          ends_at: new Date('2026-11-29T00:00:00').toISOString(),
          all_day: true,
          tag_ids: [1],
        },
      ],
    ])
    wrapper.unmount()
  })

  it('保存与删除期间禁止关闭和重复提交', async () => {
    const wrapper = mount(EventEditDialog, {
      props: {
        modelValue: true,
        event: eventAt(0),
        initialDate: '2026-11-28',
        tags: [],
        saving: true,
      },
      attachTo: document.body,
    })
    await flushPromises()
    const exposed = wrapper.vm as unknown as { requestClose: () => void; submit: () => void }

    exposed.requestClose()
    exposed.submit()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(wrapper.findComponent(VDialog).props('persistent')).toBe(true)

    await wrapper.setProps({ saving: false, deleting: true })
    exposed.requestClose()
    exposed.submit()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.emitted('save')).toBeUndefined()
    await wrapper.setProps({ deleting: false })
    exposed.requestClose()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('移动端编辑与改期对话框均全屏且无圆角', async () => {
    display.smAndDown = true
    const editor = mount(EventEditDialog, {
      props: { modelValue: true, event: null, initialDate: '2026-11-28', tags: [] },
      attachTo: document.body,
    })
    await flushPromises()
    expect(editor.findComponent(VDialog).props('fullscreen')).toBe(true)
    expect(editor.findComponent(VCard).props('rounded')).toBe('0')
    editor.unmount()

    const reschedule = mount(RescheduleConfirmDialog, {
      props: { modelValue: true, payload },
      attachTo: document.body,
    })
    await flushPromises()
    expect(reschedule.findComponent(VDialog).props('fullscreen')).toBe(true)
    expect(reschedule.findComponent(VCard).props('rounded')).toBe('0')
    reschedule.unmount()
  })

  it('改期对话框通过 v-model 取消，空载荷关闭且全天转定时提示正确', async () => {
    const toTimed = { ...payload, allDay: false, previousAllDay: true }
    const wrapper = mount(RescheduleConfirmDialog, {
      props: { modelValue: true, payload: toTimed },
      attachTo: document.body,
    })
    await flushPromises()
    expect(document.body.textContent).toContain('全天转换为定时')
    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.emitted('cancel')).toEqual([[toTimed]])
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    await wrapper.setProps({ payload: null })
    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it('编辑已有全天日程回显包含式结束日期，未修改时原样保存', async () => {
    const event = {
      ...eventAt(2),
      starts_at: new Date('2026-11-28T00:00:00').toISOString(),
      ends_at: new Date('2026-12-01T00:00:00').toISOString(),
    }
    const wrapper = mount(EventEditDialog, {
      props: { modelValue: true, event, initialDate: '2026-11-28', tags: [] },
      attachTo: document.body,
    })
    await flushPromises()
    const startInput = document.querySelector<HTMLInputElement>(
      '[data-test="event-edit-starts-at"] input',
    )
    const endInput = document.querySelector<HTMLInputElement>(
      '[data-test="event-edit-ends-at"] input',
    )
    expect(startInput?.type).toBe('date')
    expect(startInput?.value).toBe('2026-11-28')
    expect(endInput?.type).toBe('date')
    expect(endInput?.value).toBe('2026-11-30')
    expect(document.body.textContent).toContain('结束日期包含当天')

    const exposed = wrapper.vm as unknown as { submit: () => void }
    exposed.submit()
    expect(wrapper.emitted('save')).toEqual([
      [
        event.id,
        {
          title: event.title,
          description: event.description,
          location: event.location,
          starts_at: event.starts_at,
          ends_at: event.ends_at,
          all_day: true,
          tag_ids: [],
        },
      ],
    ])
    wrapper.unmount()
  })

  it('全天与定时互转保留日期，允许同日全天并拒绝结束日早于开始日', async () => {
    const wrapper = mount(EventEditDialog, {
      props: {
        modelValue: true,
        event: null,
        initialDate: '2026-11-28',
        tags: [],
      },
      attachTo: document.body,
    })
    await flushPromises()
    const exposed = wrapper.vm as unknown as {
      changeAllDay: (value: boolean) => void
      submit: () => void
    }
    setInput('[data-test="event-edit-title"] input', '家庭日')

    exposed.changeAllDay(true)
    await nextTick()
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-starts-at"] input')?.value,
    ).toBe('2026-11-28')
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-ends-at"] input')?.value,
    ).toBe('2026-11-28')

    exposed.changeAllDay(false)
    await nextTick()
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-starts-at"] input')?.value,
    ).toBe('2026-11-28T09:00')
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-ends-at"] input')?.value,
    ).toBe('2026-11-28T10:00')

    setInput('[data-test="event-edit-ends-at"] input', '2026-11-29T00:00')
    exposed.changeAllDay(true)
    await nextTick()
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-ends-at"] input')?.value,
    ).toBe('2026-11-28')

    setInput('[data-test="event-edit-ends-at"] input', '2026-11-27')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('结束时间必须晚于开始时间。')
    expect(wrapper.emitted('save')).toBeUndefined()

    setInput('[data-test="event-edit-ends-at"] input', '2026-11-28')
    exposed.submit()
    expect(wrapper.emitted('save')).toEqual([
      [
        null,
        {
          title: '家庭日',
          description: '',
          location: '',
          starts_at: new Date('2026-11-28T00:00:00').toISOString(),
          ends_at: new Date('2026-11-29T00:00:00').toISOString(),
          all_day: true,
          tag_ids: [],
        },
      ],
    ])
    wrapper.unmount()
  })

  it('关闭后重新打开才重置表单，精确到分钟的初始日期可直接编辑', async () => {
    const wrapper = mount(EventEditDialog, {
      props: {
        modelValue: false,
        event: null,
        initialDate: '2026-11-28T13:30',
        tags: [],
      },
      attachTo: document.body,
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-starts-at"] input')?.value,
    ).toBe('2026-11-28T13:30')
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-ends-at"] input')?.value,
    ).toBe('2026-11-28T14:30')
    const exposed = wrapper.vm as unknown as { changeAllDay: (value: boolean) => void }
    exposed.changeAllDay(false)
    expect(
      document.querySelector<HTMLInputElement>('[data-test="event-edit-starts-at"] input')?.value,
    ).toBe('2026-11-28T13:30')
    wrapper.unmount()
  })

  it('空开始与结束分别提示字段错误，结束早于开始时提示顺序错误', async () => {
    const wrapper = mount(EventEditDialog, {
      props: { modelValue: true, event: null, initialDate: '2026-11-28', tags: [] },
      attachTo: document.body,
    })
    await flushPromises()
    const exposed = wrapper.vm as unknown as { submit: () => void }
    setInput('[data-test="event-edit-title"] input', '日程')
    setInput('[data-test="event-edit-starts-at"] input', '')
    setInput('[data-test="event-edit-ends-at"] input', '')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('请选择开始时间。')
    expect(document.body.textContent).toContain('请选择结束时间。')

    setInput('[data-test="event-edit-starts-at"] input', '2026-11-28T12:00')
    setInput('[data-test="event-edit-ends-at"] input', '2026-11-28T10:00')
    exposed.submit()
    await nextTick()
    expect(document.body.textContent).toContain('结束时间必须晚于开始时间。')
    expect(wrapper.emitted('save')).toBeUndefined()
    wrapper.unmount()
  })

  it('删除可取消或确认，空实体确认不误发删除', async () => {
    const event = eventAt(0)
    const wrapper = mount(EventEditDialog, {
      props: { modelValue: true, event, initialDate: '2026-11-28', tags: [] },
      attachTo: document.body,
    })
    await flushPromises()
    const deleteButton = [...document.querySelectorAll('button')].find((button) =>
      button.textContent.includes('删除日程'),
    )
    deleteButton?.click()
    await nextTick()
    const cancel = [...document.querySelectorAll('button')].find((button) =>
      button.textContent.includes('保留日程'),
    )
    cancel?.click()
    await nextTick()
    expect(wrapper.findAllComponents(VDialog)[1]?.props('modelValue')).toBe(false)

    deleteButton?.click()
    await nextTick()
    document.querySelector<HTMLButtonElement>('[data-test="event-delete-confirm"]')?.click()
    expect(wrapper.emitted('remove')).toEqual([[event.id]])
    wrapper.unmount()

    const empty = mount(EventEditDialog, {
      props: { modelValue: true, event: null, initialDate: '2026-11-28', tags: [] },
      attachTo: document.body,
    })
    await flushPromises()
    empty.findAllComponents(VDialog)[1]?.vm.$emit('update:modelValue', true)
    await nextTick()
    document.querySelector<HTMLButtonElement>('[data-test="event-delete-confirm"]')?.click()
    expect(empty.emitted('remove')).toBeUndefined()
    empty.unmount()
  })

  it('未保存确认框按钮可保留编辑或放弃，v-model 打开事件原样转发', async () => {
    const wrapper = mount(EventEditDialog, {
      props: {
        modelValue: true,
        event: eventAt(0),
        initialDate: '2026-11-28',
        tags: [],
      },
      attachTo: document.body,
    })
    await flushPromises()
    setInput('[data-test="event-edit-title"] input', '未保存标题')
    const exposed = wrapper.vm as unknown as { requestClose: () => void }
    exposed.requestClose()
    await nextTick()
    document.querySelector<HTMLButtonElement>('[data-test="event-discard-cancel"]')?.click()
    await nextTick()
    expect(wrapper.findAllComponents(VDialog)[2]?.props('modelValue')).toBe(false)

    exposed.requestClose()
    await nextTick()
    document.querySelector<HTMLButtonElement>('[data-test="event-discard-confirm"]')?.click()
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', true)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([true])
    wrapper.unmount()
  })
})
