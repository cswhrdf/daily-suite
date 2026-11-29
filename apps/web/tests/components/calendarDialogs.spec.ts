import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'

import EventEditDialog from '@/components/calendar/EventEditDialog.vue'
import RescheduleConfirmDialog from '@/components/calendar/RescheduleConfirmDialog.vue'
import type { EventReschedulePayload } from '@/types/calendar'

import { eventAt } from '../fixtures/events'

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
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`找不到输入框：${selector}`)
  }
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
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
    const exposed = wrapper.vm as unknown as { confirm: () => void }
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
})
