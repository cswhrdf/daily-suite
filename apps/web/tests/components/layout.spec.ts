import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { VApp, VBottomNavigation } from 'vuetify/components'

import GlobalQuickAdd from '@/components/global/GlobalQuickAdd.vue'
import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import AppBottomNavigation from '@/components/layout/AppBottomNavigation.vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import AppNavigationDrawer from '@/components/layout/AppNavigationDrawer.vue'
import DefaultLayout from '@/layouts/DefaultLayout.vue'
import type { NavItem } from '@/router/nav'
import { useUiStore } from '@/stores/ui'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('components/Layout')
  void allure.layer('unit')
  void allure.severity('normal')
})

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
      { path: '/calendar', component: page },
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

  it('未配置动作且没有目标路由的条目渲染为普通按钮', async () => {
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppBottomNavigation, { items: [{ title: 'nav.home' }] }) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const button = wrapper.find('.v-btn')

    expect(button.text()).toBe('首页')
    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('href')).toBeUndefined()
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

  it('未配置动作且没有目标路由的条目渲染为无链接的列表项', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppNavigationDrawer, { items: [{ title: 'nav.home' }] }) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const item = wrapper.findAll('.v-list-item')[0]

    expect(item?.text()).toBe('首页')
    expect(item?.attributes('href')).toBeUndefined()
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

  it('搜索按钮打开对话框，日程快捷新建进入带日期的创建深链', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()

    await wrapper.find('[aria-label="全局搜索"]').trigger('click')
    expect(wrapper.findComponent(GlobalSearchDialog).props('modelValue')).toBe(true)
    wrapper.findComponent(GlobalSearchDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.findComponent(GlobalSearchDialog).props('modelValue')).toBe(false)

    wrapper.findComponent(GlobalQuickAdd).vm.$emit('select', 'event')
    // 路由导航在 Vue Router 内部异步收尾，需等待目标路由稳定后再断言。
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/calendar')
    })
    expect(router.currentRoute.value.query['create']).toBe('1')
    expect(router.currentRoute.value.query['date']).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    wrapper.unmount()
  })

  it('移动端头部只显示搜索图标', async () => {
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const search = wrapper.find('[aria-label="全局搜索"]')
    expect(search.text()).toBe('')
    expect(wrapper.findComponent(GlobalQuickAdd).exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('GlobalQuickAdd', () => {
  // 用对象数组 + $label 插值区分两条用例名：标题写死会让同名用例在 Allure 里被误判为 retry（假 flaky）。
  it.each([
    { label: '桌面', mobile: false, testId: 'global-quick-add' },
    { label: '移动', mobile: true, testId: 'global-quick-add-fab' },
  ])('$label 激活器均可打开菜单并选择事项', async ({ mobile, testId }) => {
    display.smAndDown = mobile
    display.mdAndUp = !mobile
    for (const type of ['sticky-note', 'todo', 'event'] as const) {
      const wrapper = mount(GlobalQuickAdd, { attachTo: document.body })
      await flushPromises()
      // get() 找不到元素会直接抛错，因此无需再断言 exists。
      const activator = wrapper.get(`[data-test="${testId}"]`)
      await activator.trigger('click')
      await flushPromises()
      const item = document.querySelector<HTMLElement>(`[data-test="quick-add-${type}"]`)
      expect(item).not.toBeNull()
      item?.click()
      await nextTick()
      expect(wrapper.emitted('select')).toEqual([[type]])
      wrapper.unmount()
      document.body.innerHTML = ''
    }
  })
})

describe('DefaultLayout', () => {
  it('快捷新建与导航动作项接入便签抽屉和路由', async () => {
    display.smAndDown = true
    display.mdAndUp = false
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: page, meta: { showInNav: true, title: 'nav.home' } },
        { path: '/todos', component: page, meta: { showInNav: true, title: 'nav.todos' } },
        { path: '/calendar', component: page, meta: { showInNav: true, title: 'nav.calendar' } },
      ],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(DefaultLayout, {
      global: {
        plugins: [pinia, router],
        stubs: {
          AppHeader: true,
          AppNavigationDrawer: true,
          AppBottomNavigation: true,
          GlobalQuickAdd: true,
          GlobalStickyNoteDrawer: true,
          GlobalSnackbar: true,
          // VMain 依赖 Vuetify 布局上下文，单测里替换为桩组件避免注入缺失。
          VMain: true,
        },
      },
    })
    const uiStore = useUiStore()
    const quickAdd = wrapper.findComponent(GlobalQuickAdd)
    expect(wrapper.findComponent(AppNavigationDrawer).props('items')).toEqual([
      { title: 'nav.home', to: '/' },
      { title: 'nav.stickyNotes', action: 'sticky-notes' },
      { title: 'nav.todos', to: '/todos' },
      { title: 'nav.calendar', to: '/calendar' },
    ])

    quickAdd.vm.$emit('select', 'sticky-note')
    expect(uiStore.stickyNoteIntent).toEqual({ focusQuickAdd: true })
    quickAdd.vm.$emit('select', 'todo')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/todos?create=1')
    })
    quickAdd.vm.$emit('select', 'event')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/calendar')
    })
    expect(router.currentRoute.value.query['create']).toBe('1')

    uiStore.closeStickyNotes()
    wrapper.findComponent(AppNavigationDrawer).vm.$emit('action', 'sticky-notes')
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    uiStore.closeStickyNotes()
    wrapper.findComponent(AppBottomNavigation).vm.$emit('action', 'unknown')
    expect(uiStore.stickyNoteDrawerOpen).toBe(false)
    wrapper.unmount()
  })
})
