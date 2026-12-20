import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VNavigationDrawer } from 'vuetify/components'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { Tag } from '@/api/tags'
import GlobalTagDrawer from '@/components/global/GlobalTagDrawer.vue'
import TagManagePanel from '@/components/tags/TagManagePanel.vue'
import { useUiStore } from '@/stores/ui'

import { tagFixtures } from '../fixtures/entities'
import { at } from '../utils/data'

beforeEach(() => {
  void allure.epic('标签')
  void allure.feature('components/GlobalTagDrawer')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})
vi.mock('@/api/tags', () => ({
  list: mocks.list,
  create: mocks.create,
  update: mocks.update,
  remove: mocks.remove,
}))

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  display.smAndDown = false
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.list.mockResolvedValue(tagFixtures.map((tag) => ({ ...tag })))
})

async function mountDrawer(): Promise<{
  wrapper: ReturnType<typeof mount<typeof GlobalTagDrawer>>
  uiStore: ReturnType<typeof useUiStore>
}> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const uiStore = useUiStore()
  uiStore.openTags()
  const wrapper = mount(GlobalTagDrawer, {
    attachTo: document.body,
    global: {
      plugins: [pinia],
      renderStubDefaultSlot: true,
      stubs: { VNavigationDrawer: true },
    },
  })
  await flushPromises()
  return { wrapper, uiStore }
}

describe('GlobalTagDrawer', () => {
  it('桌面端按 440 宽度渲染，关闭按钮与遮罩更新均正确收起抽屉', async () => {
    const { wrapper, uiStore } = await mountDrawer()
    const drawer = wrapper.findComponent(VNavigationDrawer)
    expect(drawer.props('width')).toBe(440)

    await wrapper.get('[data-test="tag-drawer-close"]').trigger('click')
    expect(uiStore.tagDrawerOpen).toBe(false)

    uiStore.openTags()
    await nextTick()
    drawer.vm.$emit('update:modelValue', true)
    expect(uiStore.tagDrawerOpen).toBe(true)
    drawer.vm.$emit('update:modelValue', false)
    expect(uiStore.tagDrawerOpen).toBe(false)
    wrapper.unmount()
  })

  it('移动端占满宽度，保存进行中阻止关闭按钮与遮罩收起', async () => {
    display.smAndDown = true
    const { wrapper, uiStore } = await mountDrawer()
    expect(wrapper.findComponent(VNavigationDrawer).props('width')).toBe('100%')

    const request = deferred<Tag>()
    mocks.create.mockReturnValueOnce(request.promise)
    await wrapper.get('[data-test="tag-name-input"] input').setValue('新标签')
    const panel = wrapper.findComponent(TagManagePanel).vm as unknown as {
      submit: () => Promise<void>
    }
    const submitting = panel.submit()
    await flushPromises()
    expect(wrapper.get('[data-test="tag-drawer-close"]').attributes('disabled')).toBeDefined()

    wrapper.findComponent(VNavigationDrawer).vm.$emit('update:modelValue', false)
    expect(uiStore.tagDrawerOpen).toBe(true)

    request.resolve({ ...at(tagFixtures, 0), id: 9, name: '新标签' })
    await submitting
    await flushPromises()
    wrapper.findComponent(VNavigationDrawer).vm.$emit('update:modelValue', false)
    expect(uiStore.tagDrawerOpen).toBe(false)
    wrapper.unmount()
  })
})
