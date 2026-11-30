import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import StickyNoteDrawerItem from '@/components/sticky-notes/StickyNoteDrawerItem.vue'

import { copyStickyNoteFixtures } from '../fixtures/entities'
import { at } from '../utils/data'
beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('components/StickyNoteDrawerItem')
  void allure.layer('unit')
  void allure.severity('normal')
})

const MenuStub = {
  template: '<div><slot name="activator" :props="{}" /><slot /></div>',
}

function mountItem(
  note: ReturnType<typeof copyStickyNoteFixtures>[number],
  options?: { busy?: boolean; index?: number; total?: number },
): ReturnType<typeof mount> {
  return mount(StickyNoteDrawerItem, {
    props: {
      busy: options?.busy ?? false,
      index: options?.index ?? 1,
      note,
      total: options?.total ?? 3,
    },
    global: { stubs: { VMenu: MenuStub } },
  })
}

describe('StickyNoteDrawerItem', () => {
  it('渲染定高紧凑行，点击编辑并从更多菜单发出全部 camelCase 动作', async () => {
    const pinned = at(copyStickyNoteFixtures(), 0)
    const wrapper = mountItem(pinned)

    expect(wrapper.classes()).toContain('sticky-note-drawer-item')
    expect(wrapper.attributes('data-test')).toBe('sticky-note-drawer-item-1')
    expect(wrapper.attributes('style')).toContain('--sticky-note-color: #FFF0D9')
    expect(wrapper.text()).toContain('本周采购')
    expect(wrapper.text()).toContain('牛奶、鸡蛋、燕麦')
    expect(wrapper.text()).toContain('置顶')
    expect(wrapper.text()).toContain('更新于')
    expect(wrapper.html()).toContain('mdi-pin')
    expect(wrapper.find('[aria-label="便签“本周采购”的更多操作"]').exists()).toBe(true)

    await wrapper.find('[data-test="sticky-note-more-1"]').trigger('click')
    await wrapper.find('[data-test="sticky-note-edit-1"]').trigger('click')
    await wrapper.find('[data-test="sticky-note-action-pin-1"]').trigger('click')
    await wrapper.find('[data-test="sticky-note-action-archive-1"]').trigger('click')
    await wrapper.find('[data-test="sticky-note-action-convert-1"]').trigger('click')
    await wrapper.find('[data-test="sticky-note-action-up-1"]').trigger('click')
    await wrapper.find('[data-test="sticky-note-action-down-1"]').trigger('click')

    expect(wrapper.emitted('edit')).toEqual([[pinned]])
    expect(wrapper.emitted('togglePin')).toEqual([[pinned]])
    expect(wrapper.emitted('archive')).toEqual([[pinned]])
    expect(wrapper.emitted('convert')).toEqual([[pinned]])
    expect(wrapper.emitted('move')).toEqual([
      [1, -1],
      [1, 1],
    ])
    wrapper.unmount()
  })

  it('归档与无标题便签同时提供文字图标和恢复动作', async () => {
    const archived = { ...at(copyStickyNoteFixtures(), 2), is_pinned: true }
    const wrapper = mountItem(archived, { index: 0, total: 1 })

    expect(wrapper.text()).toContain('无标题便签')
    expect(wrapper.text()).toContain('置顶')
    expect(wrapper.text()).toContain('已归档')
    expect(wrapper.html()).toContain('mdi-archive')
    expect(wrapper.find('[data-test="sticky-note-action-restore-3"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="sticky-note-action-archive-3"]').exists()).toBe(false)
    await wrapper.find('[data-test="sticky-note-action-restore-3"]').trigger('click')
    expect(wrapper.emitted('restore')).toEqual([[archived]])
    wrapper.unmount()
  })

  it('忙碌时禁用编辑和菜单，边界项禁用对应移动动作', () => {
    const note = at(copyStickyNoteFixtures(), 1)
    const first = mountItem(note, { index: 0, total: 2 })
    expect(first.find('[data-test="sticky-note-action-up-2"]').classes()).toContain(
      'v-list-item--disabled',
    )
    expect(first.find('[data-test="sticky-note-action-down-2"]').classes()).not.toContain(
      'v-list-item--disabled',
    )
    first.unmount()

    const last = mountItem(note, { busy: true, index: 1, total: 2 })
    expect(last.find('[data-test="sticky-note-edit-2"]').attributes('disabled')).toBeDefined()
    expect(last.find('[data-test="sticky-note-more-2"]').attributes('disabled')).toBeDefined()
    expect(last.find('[data-test="sticky-note-action-down-2"]').classes()).toContain(
      'v-list-item--disabled',
    )
    last.unmount()
  })
})
