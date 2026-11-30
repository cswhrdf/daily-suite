import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import GlobalStickyNoteDrawer from '@/components/global/GlobalStickyNoteDrawer.vue'
import { useUiStore } from '@/stores/ui'

import { copyStickyNoteFixtures, tagFixtures } from '../fixtures/entities'
import { componentAxeOptions, expectNoA11yViolations } from './axe-helper'
beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('a11y/GlobalStickyNoteDrawer')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({ listNotes: vi.fn(), listTags: vi.fn() }))

vi.mock('@/api/stickyNotes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/stickyNotes')>()
  return { ...actual, listPage: mocks.listNotes }
})

vi.mock('@/api/tags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/tags')>()
  return { ...actual, list: mocks.listTags }
})

beforeEach(() => {
  mocks.listNotes.mockReset().mockResolvedValue({
    count: 2,
    next: null,
    previous: null,
    results: copyStickyNoteFixtures().filter((note) => !note.is_archived),
  })
  mocks.listTags.mockReset().mockResolvedValue(tagFixtures.map((tag) => ({ ...tag })))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {
        // 静态扫描不需要响应尺寸变化。
      }

      disconnect(): void {
        // 测试桩无需额外清理。
      }

      unobserve(): void {
        // 测试桩无需取消观察。
      }
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('便签抽屉可访问性', () => {
  it('打开后的真实卡片与表单无 axe 违规', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useUiStore().openStickyNotes()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(GlobalStickyNoteDrawer, {
      global: {
        plugins: [pinia, router],
        renderStubDefaultSlot: true,
        stubs: {
          VNavigationDrawer: {
            template: '<aside aria-label="便签"><slot /></aside>',
          },
          VVirtualScroll: {
            props: ['items'],
            template: `
              <div class="v-virtual-scroll">
                <slot v-for="(item, index) in items" :key="item.id" :index="index" :item="item" />
              </div>
            `,
          },
        },
      },
      attachTo: document.body,
    })
    await flushPromises()

    try {
      expect(wrapper.text()).toContain('本周采购')
      await expectNoA11yViolations(wrapper.element as Element, componentAxeOptions)
    } finally {
      wrapper.unmount()
    }
  })
})
