import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { VCard, VDialog } from 'vuetify/components'

import GlobalShortcutsDialog from '@/components/global/GlobalShortcutsDialog.vue'
import { useUiStore } from '@/stores/ui'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('components/GlobalShortcutsDialog')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

function query(selector: string): HTMLElement {
  const element = document.querySelector(selector)
  if (element === null || !(element instanceof HTMLElement)) {
    throw new Error(`找不到测试元素：${selector}`)
  }
  return element
}

async function makeRouter(path: string, title?: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: { template: '<div />' }, meta: { title: 'nav.notes' } },
      { path: '/todos', component: { template: '<div />' }, meta: { title: 'nav.todos' } },
      {
        path: '/plain',
        component: { template: '<div />' },
        meta: title === undefined ? {} : { title },
      },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

interface Mounted {
  wrapper: ReturnType<typeof mount>
  uiStore: ReturnType<typeof useUiStore>
  router: Router
}

async function mountDialog(
  options: { path?: string; title?: string; registerAll?: boolean } = {},
): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const uiStore = useUiStore()
  if (options.registerAll !== false) {
    uiStore.registerShortcuts(['globalSearch', 'shortcutsPanel'], 'global')
    uiStore.registerShortcuts(
      [
        'notesSearch',
        'notesNew',
        'notesNewFolder',
        'saveNote',
        'rename',
        'noteOpen',
        'folderToggle',
      ],
      'page',
    )
    uiStore.registerShortcuts(['stickySubmit', 'tagSubmit'], 'overlay')
  }
  const router = await makeRouter(options.path ?? '/notes', options.title)
  const wrapper = mount(GlobalShortcutsDialog, {
    props: { modelValue: true },
    global: { plugins: [pinia, router] },
    attachTo: document.body,
  })
  await flushPromises()
  await nextTick()
  return { wrapper, uiStore, router }
}

beforeEach(() => {
  display.smAndDown = false
  document.body.innerHTML = ''
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('GlobalShortcutsDialog', () => {
  it('按固定分组渲染已登记快捷键、作用域说明与平台信息', async () => {
    vi.stubGlobal('navigator', { platform: 'Win32' })
    const { wrapper } = await mountDialog()

    expect(query('[data-test="global-shortcuts-dialog"]').textContent).toContain('快捷键')
    expect(query('[data-test="shortcuts-subtitle"]').textContent).toContain('当前页面 · 笔记')
    expect(query('[data-test="shortcuts-platform"]').textContent).toContain('Windows / Linux')
    expect(
      Array.from(document.querySelectorAll('[data-test^="shortcuts-group-"]')).map((element) =>
        element.getAttribute('data-test'),
      ),
    ).toEqual([
      'shortcuts-group-global',
      'shortcuts-group-page',
      'shortcuts-group-overlay',
      'shortcuts-group-common',
    ])

    expect(query('[data-test="shortcuts-group-page"]').textContent).toContain(
      '当前页面快捷键 · 笔记',
    )
    expect(query('[data-test="shortcut-row-globalSearch"]').textContent).toContain('全局搜索')
    const saveRow = query('[data-test="shortcut-row-saveNote"]')
    expect(saveRow.textContent).toContain('保存笔记')
    expect(saveRow.textContent).toContain('编辑器聚焦时')
    expect(saveRow.querySelectorAll('kbd').length).toBeGreaterThan(0)
    const tabRow = query('[data-test="shortcut-row-tab"]')
    expect(Array.from(tabRow.querySelectorAll('kbd')).map((key) => key.textContent.trim())).toEqual(
      ['Tab', 'Shift', 'Tab'],
    )
    expect(wrapper.findComponent(VDialog).props('fullscreen')).toBe(false)
    expect(wrapper.findComponent(VCard).props('rounded')).toBe('lg')
    wrapper.unmount()
  })

  it('macOS 平台显示符号徽标，页内切换路由与登记变化时实时更新', async () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' })
    const { wrapper, uiStore, router } = await mountDialog()
    expect(query('[data-test="shortcuts-platform"]').textContent).toContain('macOS')
    expect(
      Array.from(query('[data-test="shortcut-row-notesNew"]').querySelectorAll('kbd')).map((key) =>
        key.textContent.trim(),
      ),
    ).toEqual(['⌘', '⌥', 'N'])

    await router.push('/todos')
    await nextTick()
    expect(query('[data-test="shortcuts-subtitle"]').textContent).toContain('当前页面 · 待办')
    expect(query('[data-test="shortcuts-group-page"]').textContent).toContain(
      '当前页面快捷键 · 待办',
    )

    await router.push('/plain')
    await nextTick()
    expect(query('[data-test="shortcuts-group-page"]').textContent).toContain('当前页面快捷键')
    expect(query('[data-test="shortcuts-group-page"]').textContent).not.toContain('· 待办')

    uiStore.unregisterShortcuts(['notesSearch'], 'page')
    await nextTick()
    expect(document.querySelector('[data-test="shortcut-row-notesSearch"]')).toBeNull()
    uiStore.registerShortcuts(['notesSearch'], 'page')
    await nextTick()
    expect(document.querySelector('[data-test="shortcut-row-notesSearch"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('无页面级快捷键时仅页面分组展示空状态，其余已登记分组与通用交互继续渲染', async () => {
    const { wrapper } = await mountDialog({ registerAll: false })
    expect(query('[data-test="shortcuts-group-page"]').textContent).toContain(
      '当前页面没有专属快捷键',
    )
    expect(query('[data-test="shortcuts-group-page"]').textContent).toContain(
      '全局快捷键在任何页面都可用。',
    )
    // 全局与浮层均未登记时省略分组，通用交互仍为静态展示。
    expect(document.querySelector('[data-test="shortcuts-group-global"]')).toBeNull()
    expect(document.querySelector('[data-test="shortcuts-group-overlay"]')).toBeNull()
    expect(document.querySelector('[data-test="shortcuts-group-common"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('头部关闭、底部关闭与对话框事件均可关闭，移动端全屏并隐藏 Esc 提示', async () => {
    display.smAndDown = true
    vi.stubGlobal('navigator', { platform: 'Win32' })
    const { wrapper } = await mountDialog()
    expect(wrapper.findComponent(VDialog).props('fullscreen')).toBe(true)
    expect(wrapper.findComponent(VCard).props('rounded')).toBe('0')
    expect(query('[data-test="global-shortcuts-dialog"]').classList).toContain(
      'global-shortcuts-dialog-mobile',
    )
    expect(document.body.textContent).not.toContain('按 Esc 关闭')
    expect(document.body.textContent).toContain('当前页面 · 笔记')

    query('[data-test="shortcuts-close"]').click()
    await nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

    query('[data-test="shortcuts-footer-close"]').click()
    await nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false], [false]])

    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false], [false], [false]])
    wrapper.unmount()
  })
})
