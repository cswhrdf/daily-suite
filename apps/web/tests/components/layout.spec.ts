import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { VApp, VBottomNavigation } from 'vuetify/components'

import GlobalQuickAdd from '@/components/global/GlobalQuickAdd.vue'
import AppBottomNavigation from '@/components/layout/AppBottomNavigation.vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import AppNavigationDrawer from '@/components/layout/AppNavigationDrawer.vue'
import type { NavItem } from '@/router/nav'
import { useUiStore } from '@/stores/ui'

const display = vi.hoisted(() => ({ smAndDown: true, mdAndUp: false }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({
      smAndDown: display.smAndDown,
      mdAndUp: display.mdAndUp,
    }),
  }
})

const page = defineComponent({ template: '<div />' })
const items: NavItem[] = [
  { title: 'nav.home', to: '/' },
  { title: 'nav.stickyNotes', action: 'sticky-notes' },
  { title: 'nav.todos', to: '/todos' },
]

async function testRouter(path: string, title?: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: page, meta: title === undefined ? {} : { title } },
      { path: '/todos', component: page },
      { path: '/other', component: page },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

beforeEach(() => {
  display.smAndDown = true
  display.mdAndUp = false
  setActivePinia(createPinia())
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AppBottomNavigation', () => {
  it('移动端渲染导航项并选中当前路径', async () => {
    const router = await testRouter('/todos')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppBottomNavigation, { items }) },
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()

    const navigation = wrapper.findComponent(VBottomNavigation)
    expect(navigation.exists()).toBe(true)
    expect(navigation.props('modelValue')).toBe('/todos')
    expect(wrapper.findAll('.v-btn').map((button) => button.text())).toEqual([
      '首页',
      '便签',
      '待办',
    ])
    wrapper.unmount()
  })

  it('当前路径不在清单时清空选中值，桌面端不渲染', async () => {
    const unmatchedRouter = await testRouter('/other')
    const unmatched = mount(VApp, {
      slots: { default: () => h(AppBottomNavigation, { items }) },
      global: { plugins: [unmatchedRouter] },
    })
    expect(unmatched.findComponent(VBottomNavigation).props('modelValue')).toBe('')
    unmatched.unmount()

    display.smAndDown = false
    display.mdAndUp = true
    const desktopRouter = await testRouter('/')
    const desktop = mount(VApp, {
      slots: { default: () => h(AppBottomNavigation, { items }) },
      global: { plugins: [desktopRouter] },
    })
    expect(desktop.findComponent(VBottomNavigation).exists()).toBe(false)
    desktop.unmount()
  })

  it('便签动作项只发出动作且不改变路由或路由选中态', async () => {
    const router = await testRouter('/todos')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppBottomNavigation, { items }) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const navigation = wrapper.findComponent(AppBottomNavigation)

    await wrapper.find('[data-test="bottom-nav-action-sticky-notes"]').trigger('click')

    expect(navigation.emitted('action')).toEqual([['sticky-notes']])
    expect(router.currentRoute.value.path).toBe('/todos')
    expect(navigation.findComponent(VBottomNavigation).props('modelValue')).toBe('/todos')
    wrapper.unmount()
  })
})

describe('AppNavigationDrawer', () => {
  it('桌面侧栏在首页与待办之间渲染便签按钮并发出动作', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppNavigationDrawer, { items }) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const action = wrapper.find('[data-test="nav-action-sticky-notes"]')

    expect(action.element.tagName).toBe('BUTTON')
    await action.trigger('click')

    expect(wrapper.findComponent(AppNavigationDrawer).emitted('action')).toEqual([['sticky-notes']])
    expect(router.currentRoute.value.path).toBe('/')
    expect(wrapper.findAll('.v-list-item').map((item) => item.text())).toEqual([
      '首页',
      '便签',
      '待办',
    ])
    wrapper.unmount()
  })
})

describe('AppHeader', () => {
  it('使用路由标题，缺少标题时回退应用名称', async () => {
    const titledRouter = await testRouter('/', 'nav.todos')
    const titled = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [titledRouter] },
    })
    expect(titled.text()).toContain('待办')
    titled.unmount()

    const fallbackRouter = await testRouter('/other')
    const fallback = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [fallbackRouter] },
    })
    expect(fallback.text()).toContain('Daily Suite')
    fallback.unmount()
  })

  it('常驻便签图标打开抽屉，快捷新建便签携带聚焦意图', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const uiStore = useUiStore()

    await wrapper.find('[data-test="app-header-sticky-notes"]').trigger('click')
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    expect(uiStore.stickyNoteIntent).toBeNull()

    uiStore.closeStickyNotes()
    wrapper.findComponent(GlobalQuickAdd).vm.$emit('select', 'sticky-note')
    await nextTick()
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    expect(uiStore.stickyNoteIntent).toEqual({ focusQuickAdd: true })
    expect(router.currentRoute.value.path).toBe('/')
    wrapper.unmount()
  })
})
