import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CalendarToolbar from '@/components/calendar/CalendarToolbar.vue'
import TagFilterMenu from '@/components/tags/TagFilterMenu.vue'
beforeEach(() => {
  void allure.epic('日程')
  void allure.feature('components/CalendarToolbar')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

beforeEach(() => {
  display.smAndDown = false
})

describe('CalendarToolbar', () => {
  it('转发前后导航、今天、三种视图与标签筛选', async () => {
    const wrapper = mount(CalendarToolbar, {
      props: { title: '2026年11月', view: 'month', selectedTag: null, tags: [] },
      global: { stubs: { TagFilterMenu: true } },
    })
    const navigation = wrapper.findAll('.calendar-toolbar-navigation .v-btn')
    await navigation[0]?.trigger('click')
    await wrapper.get('[data-test="calendar-today"]').trigger('click')
    await navigation[2]?.trigger('click')
    for (const view of ['month', 'week', 'day'] as const) {
      await wrapper.get(`[data-test="calendar-view-${view}"]`).trigger('click')
    }
    await wrapper.get('[data-test="calendar-create"]').trigger('click')
    wrapper.findComponent(TagFilterMenu).vm.$emit('update:modelValue', 7)

    expect(wrapper.emitted('previous')).toEqual([[]])
    expect(wrapper.emitted('today')).toEqual([[]])
    expect(wrapper.emitted('next')).toEqual([[]])
    expect(wrapper.emitted('update:view')).toEqual([['month'], ['week'], ['day']])
    expect(wrapper.emitted('create')).toEqual([[]])
    expect(wrapper.emitted('update:selectedTag')).toEqual([[7]])
    expect(wrapper.get('[data-test="calendar-view-month"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-test="calendar-view-week"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('[data-test="calendar-view-month"]').text()).toBe('月')
    // 新建入口随页头移除后由工具栏承接，按钮位于 actions 行最右。
    const create = wrapper.get('[data-test="calendar-create"]')
    expect(create.text()).toBe('新建日程')
    expect(wrapper.get('.calendar-toolbar-actions').element.lastElementChild).toBe(create.element)
    wrapper.unmount()
  })

  it('移动端使用图标小按钮，标签加载时禁用筛选', () => {
    display.smAndDown = true
    const wrapper = mount(CalendarToolbar, {
      props: {
        title: '2026年11月28日',
        view: 'day',
        selectedTag: 1,
        tags: [],
        tagsLoading: true,
      },
      global: { stubs: { TagFilterMenu: true } },
    })

    expect(wrapper.classes()).toContain('calendar-toolbar-mobile')
    expect(wrapper.get('[data-test="calendar-view-day"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findComponent(TagFilterMenu).props('disabled')).toBe(true)
    expect(wrapper.findComponent(TagFilterMenu).props('loading')).toBe(true)
    expect(wrapper.find('.calendar-toolbar-view-mode').find('.ms-2').exists()).toBe(false)
    wrapper.unmount()
  })
})
