import { mount } from '@vue/test-utils'
import { VChip, VSelect, VTooltip } from 'vuetify/components'
import { beforeEach, describe, expect, it } from 'vitest'

import CollapsedChipsSelect from '@/components/shared/CollapsedChipsSelect.vue'
import type { ChipSelectItem } from '@/types/chipSelect'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('components/CollapsedChipsSelect')
  void allure.layer('unit')
  void allure.severity('normal')
})

const weekdayItems: ChipSelectItem<string>[] = [
  { title: '周一', value: 'MO' },
  { title: '周二', value: 'TU' },
  { title: '周三', value: 'WE' },
  { title: '周四', value: 'TH' },
  { title: '周五', value: 'FR' },
]

describe('CollapsedChipsSelect', () => {
  it('按 items 顺序展示前三项，并仅用 tooltip 补充隐藏项', () => {
    const wrapper = mount(CollapsedChipsSelect, {
      props: {
        clearable: true,
        dataTest: 'weekdays',
        disabled: true,
        items: weekdayItems,
        label: '每周重复日期',
        modelValue: ['FR', 'MO', 'WE', 'TH'],
      },
    })
    const select = wrapper.getComponent(VSelect)
    const chips = wrapper
      .findAllComponents(VChip)
      .filter((chip) => chip.attributes('data-test') === 'collapsed-chips-select-chip')
    const overflow = wrapper.get('[data-test="collapsed-chips-select-overflow"]')

    expect(select.attributes('data-test')).toBe('weekdays')
    expect(select.props()).toMatchObject({
      clearable: true,
      disabled: true,
      label: '每周重复日期',
      modelValue: ['FR', 'MO', 'WE', 'TH'],
      multiple: true,
      variant: 'outlined',
    })
    expect(chips.map((chip) => chip.text())).toEqual(['周一', '周三', '周四'])
    expect(chips.every((chip) => chip.props('color') === 'primary')).toBe(true)
    expect(overflow.text()).toBe('+1')
    expect(overflow.attributes('aria-label')).toBe('另有 1 个已选')
    expect(overflow.attributes('tabindex')).toBe('0')
    expect(wrapper.getComponent(VTooltip).props('text')).toBe('周五')
  })

  it('支持自定义可见数量，折叠文案不包含已经展示的 chip', () => {
    const items: ChipSelectItem<number>[] = [
      { title: '1 号', value: 1 },
      { title: '2 号', value: 2 },
      { title: '3 号', value: 3 },
    ]
    const wrapper = mount(CollapsedChipsSelect, {
      props: { items, label: '每月几号', maxVisible: 1, modelValue: [3, 1, 2] },
    })
    const chips = wrapper
      .findAllComponents(VChip)
      .filter((chip) => chip.attributes('data-test') === 'collapsed-chips-select-chip')
    const overflow = wrapper.get('[data-test="collapsed-chips-select-overflow"]')

    expect(chips.map((chip) => chip.text())).toEqual(['1 号'])
    expect(overflow.text()).toBe('+2')
    expect(overflow.attributes('aria-label')).toBe('另有 2 个已选')
    expect(wrapper.getComponent(VTooltip).props('text')).toBe('2 号、3 号')
  })

  it('转发选中与清除后的数组', () => {
    const wrapper = mount(CollapsedChipsSelect, {
      props: {
        clearable: true,
        items: weekdayItems,
        label: '每周重复日期',
        modelValue: [],
      },
    })
    const select = wrapper.getComponent(VSelect)

    select.vm.$emit('update:modelValue', ['MO', 'FR'])
    select.vm.$emit('update:modelValue', [])

    expect(wrapper.emitted('update:modelValue')).toEqual([[['MO', 'FR']], [[]]])
  })

  it('空选中不渲染 chip 或折叠提示，并使用默认开关状态', () => {
    const wrapper = mount(CollapsedChipsSelect, {
      props: { items: weekdayItems, label: '每周重复日期', modelValue: [] },
    })
    const select = wrapper.getComponent(VSelect)

    expect(wrapper.findAllComponents(VChip)).toHaveLength(0)
    expect(wrapper.findComponent(VTooltip).exists()).toBe(false)
    expect(select.attributes('data-test')).toBeUndefined()
    expect(select.props('clearable')).toBe(false)
    expect(select.props('disabled')).toBe(false)
  })
})
