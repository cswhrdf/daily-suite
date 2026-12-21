import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { VApp, VBottomNavigation, VNavigationDrawer, VTooltip } from 'vuetify/components'

import GlobalQuickAdd from '@/components/global/GlobalQuickAdd.vue'
import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import GlobalShortcutsDialog from '@/components/global/GlobalShortcutsDialog.vue'
import GlobalTagDrawer from '@/components/global/GlobalTagDrawer.vue'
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
  { title: 'nav.home', to: '/', icon: 'mdi-home-outline' },
  { title: 'nav.stickyNotes', action: 'sticky-notes', icon: 'mdi-note-text-outline' },
  { title: 'nav.todos', to: '/todos', icon: 'mdi-format-list-checks' },
]

async function testRouter(path: string, title?: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: page, meta: title === undefined ? {} : { title } },
      { path: '/todos', component: page },
      { path: '/calendar', component: page },
      { path: '/notes', name: 'notes', component: page },
      { path: '/settings/plugins', name: 'plugin-settings', component: page },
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
  it('桌面竖栏宽 64，图标下方直接渲染小字标签且不再挂载提示层', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/todos')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppNavigationDrawer, { items }) },
      global: { plugins: [router] },
    })
    await flushPromises()

    expect(wrapper.findComponent(VNavigationDrawer).props('width')).toBe('64')
    const buttons = wrapper.findAll('.v-navigation-drawer .v-btn')
    expect(buttons.map((button) => button.attributes('aria-label'))).toEqual([
      '首页',
      '便签',
      '待办',
    ])
    expect(buttons.map((button) => button.attributes('title'))).toEqual(['首页', '便签', '待办'])
    expect(buttons.map((button) => button.text())).toEqual(['首页', '便签', '待办'])
    expect(buttons.map((button) => button.find('.v-icon').classes())).toEqual([
      expect.arrayContaining(['mdi-home-outline']),
      expect.arrayContaining(['mdi-note-text-outline']),
      expect.arrayContaining(['mdi-format-list-checks']),
    ])
    // 文字已直接可见，不再需要悬浮提示层。
    expect(wrapper.findComponent(VTooltip).exists()).toBe(false)
    // 当前模块用 nav-item-active 承载激活底色，图标强调仍交给 Vuetify 的 active-color。
    expect(buttons.map((button) => button.classes().includes('nav-item-active'))).toEqual([
      false,
      false,
      true,
    ])
    expect(buttons.at(2)?.classes()).toContain('text-primary')
    expect(buttons.at(0)?.classes()).toContain('text-on-surface-variant')
    wrapper.unmount()
  })

  it('动作项以图标加文字按钮发出动作且不改变路由', async () => {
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
    expect(action.text()).toBe('便签')
    await action.trigger('click')

    expect(wrapper.findComponent(AppNavigationDrawer).emitted('action')).toEqual([['sticky-notes']])
    expect(router.currentRoute.value.path).toBe('/')
    wrapper.unmount()
  })
})

describe('AppHeader', () => {
  it('左侧展示品牌与当前页面名，右侧按搜索、便签、标签、插件顺序排列全局动作', async () => {
    const titledRouter = await testRouter('/', 'nav.todos')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [titledRouter] },
    })
    await flushPromises()

    const logo = wrapper.get('.app-header-logo')
    expect(logo.attributes('aria-hidden')).toBe('true')
    expect(logo.text()).toBe('D')
    expect(wrapper.get('.app-header-title').text()).toBe('Daily Suite')
    expect(wrapper.get('.app-header-page').text()).toBe('待办')
    // 快捷新建已移出顶栏，首页与移动端布局各自保留入口。
    expect(wrapper.findComponent(GlobalQuickAdd).exists()).toBe(false)
    expect(
      wrapper.findAll('.v-app-bar .v-btn').map((button) => button.attributes('aria-label')),
    ).toEqual(['全局搜索', '便签', '标签', '插件设置', '打开快捷键面板'])
    expect(wrapper.find('[data-test="app-header-sticky-notes"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="app-header-tags"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="app-header-plugin-settings"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="app-header-shortcuts"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('路由未声明标题时不渲染页面名', async () => {
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
    })
    await flushPromises()

    expect(wrapper.find('.app-header-title').text()).toBe('Daily Suite')
    expect(wrapper.find('.app-header-page').exists()).toBe(false)
    wrapper.unmount()
  })

  it('常驻便签与标签图标打开各自抽屉并显示唤出态', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const uiStore = useUiStore()
    const stickyNotes = wrapper.get('[data-test="app-header-sticky-notes"]')

    expect(stickyNotes.classes()).toContain('v-btn--variant-text')
    expect(stickyNotes.classes()).toContain('text-on-surface-variant')

    await stickyNotes.trigger('click')
    await nextTick()
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    expect(uiStore.stickyNoteIntent).toBeNull()
    const opened = wrapper.get('[data-test="app-header-sticky-notes"]')
    expect(opened.classes()).toContain('v-btn--variant-tonal')
    expect(opened.classes()).toContain('text-primary')

    uiStore.closeStickyNotes()
    await nextTick()
    expect(wrapper.get('[data-test="app-header-sticky-notes"]').classes()).toContain(
      'v-btn--variant-text',
    )

    const tags = wrapper.get('[data-test="app-header-tags"]')
    expect(tags.classes()).toContain('v-btn--variant-text')
    expect(tags.classes()).toContain('text-on-surface-variant')
    await tags.trigger('click')
    await nextTick()
    expect(uiStore.tagDrawerOpen).toBe(true)
    const tagsOpened = wrapper.get('[data-test="app-header-tags"]')
    expect(tagsOpened.classes()).toContain('v-btn--variant-tonal')
    expect(tagsOpened.classes()).toContain('text-primary')

    uiStore.closeTags()
    await nextTick()
    expect(wrapper.get('[data-test="app-header-tags"]').classes()).toContain('v-btn--variant-text')
    expect(router.currentRoute.value.path).toBe('/')
    wrapper.unmount()
  })

  it('搜索按钮打开并可关闭全局搜索对话框', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()

    await wrapper.find('[data-test="app-header-search"]').trigger('click')
    expect(wrapper.findComponent(GlobalSearchDialog).props('modelValue')).toBe(true)
    wrapper.findComponent(GlobalSearchDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.findComponent(GlobalSearchDialog).props('modelValue')).toBe(false)
    wrapper.unmount()
  })

  it('桌面端搜索按钮展示快捷键与 aria，Ctrl/Cmd+K 打开全局搜索且不拦截普通字符', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()
    const search = wrapper.get('[data-test="app-header-search"]')
    expect(search.attributes('aria-keyshortcuts')).toBe('Control+K Meta+K')
    expect(search.attributes('aria-label')).toBe('全局搜索 Ctrl + K')
    expect(search.text()).toContain('Ctrl + K')

    const open = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: 'k',
    })
    window.dispatchEvent(open)
    await nextTick()
    expect(open.defaultPrevented).toBe(true)
    expect(wrapper.findComponent(GlobalSearchDialog).props('modelValue')).toBe(true)

    const plain = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'k' })
    window.dispatchEvent(plain)
    await nextTick()
    expect(plain.defaultPrevented).toBe(false)
    wrapper.unmount()
  })

  it('笔记页 Ctrl/Cmd+K 仍打开全局搜索，阻塞浮层与行内标题时抑制动作', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const notesRouter = await testRouter('/notes')
    const notesHeader = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [notesRouter] },
      attachTo: document.body,
    })
    await flushPromises()
    const searchInput = document.createElement('input')
    searchInput.dataset['test'] = 'notes-search'
    document.body.append(searchInput)
    const focusEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: 'k',
    })
    window.dispatchEvent(focusEvent)
    await nextTick()
    expect(focusEvent.defaultPrevented).toBe(true)
    expect(notesHeader.findComponent(GlobalSearchDialog).props('modelValue')).toBe(true)
    searchInput.remove()
    notesHeader.unmount()

    const homeRouter = await testRouter('/')
    const homeHeader = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [homeRouter] },
      attachTo: document.body,
    })
    await flushPromises()
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay--active'
    overlay.innerHTML = '<div role="dialog"></div>'
    document.body.append(overlay)
    window.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 'k' }),
    )
    await nextTick()
    expect(homeHeader.findComponent(GlobalSearchDialog).props('modelValue')).toBe(false)
    overlay.remove()
    const inline = document.createElement('div')
    inline.dataset['shortcutGuard'] = 'inline-title'
    const inlineInput = document.createElement('input')
    inline.append(inlineInput)
    document.body.append(inline)
    const inlineEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: 'k',
    })
    inlineInput.dispatchEvent(inlineEvent)
    await nextTick()
    expect(inlineEvent.defaultPrevented).toBe(true)
    expect(homeHeader.findComponent(GlobalSearchDialog).props('modelValue')).toBe(false)
    homeHeader.unmount()
  })

  it('移动端头部只显示搜索图标', async () => {
    const router = await testRouter('/')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
    })
    await flushPromises()
    const search = wrapper.find('[data-test="app-header-search"]')
    expect(search.attributes('aria-label')).toBe('全局搜索')
    expect(search.text()).toBe('')
    expect(wrapper.findComponent(GlobalQuickAdd).exists()).toBe(false)
    wrapper.unmount()
  })

  it('快捷键入口登记全局快捷键，按钮与 Ctrl/Cmd+/ 均可切换面板，其它阻塞浮层时不打开', async () => {
    display.smAndDown = false
    display.mdAndUp = true
    const router = await testRouter('/notes', 'nav.notes')
    const wrapper = mount(VApp, {
      slots: { default: () => h(AppHeader) },
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()
    const uiStore = useUiStore()
    expect(uiStore.registeredShortcuts).toEqual(
      expect.arrayContaining([
        { id: 'globalSearch', scope: 'global' },
        { id: 'shortcutsPanel', scope: 'global' },
      ]),
    )
    const button = wrapper.get('[data-test="app-header-shortcuts"]')
    expect(button.attributes('aria-label')).toBe('打开快捷键面板')
    expect(button.attributes('aria-keyshortcuts')).toBe('Control+/ Meta+/')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(button.classes()).toContain('v-btn--variant-text')
    expect(button.classes()).toContain('text-on-surface-variant')

    await button.trigger('click')
    await nextTick()
    expect(wrapper.findComponent(GlobalShortcutsDialog).props('modelValue')).toBe(true)
    expect(wrapper.get('[data-test="app-header-shortcuts"]').attributes('aria-expanded')).toBe(
      'true',
    )
    expect(wrapper.get('[data-test="app-header-shortcuts"]').classes()).toContain(
      'v-btn--variant-tonal',
    )

    const closeEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: '/',
    })
    window.dispatchEvent(closeEvent)
    await nextTick()
    expect(closeEvent.defaultPrevented).toBe(true)
    expect(wrapper.findComponent(GlobalShortcutsDialog).props('modelValue')).toBe(false)

    const openEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: '/',
    })
    window.dispatchEvent(openEvent)
    await nextTick()
    expect(openEvent.defaultPrevented).toBe(true)
    expect(wrapper.findComponent(GlobalShortcutsDialog).props('modelValue')).toBe(true)
    wrapper.findComponent(GlobalShortcutsDialog).vm.$emit('update:modelValue', false)
    await nextTick()

    const overlay = document.createElement('div')
    overlay.className = 'v-overlay--active'
    overlay.innerHTML = '<div role="dialog"></div>'
    document.body.append(overlay)
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        key: '/',
      }),
    )
    await nextTick()
    expect(wrapper.findComponent(GlobalShortcutsDialog).props('modelValue')).toBe(false)
    overlay.remove()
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
        { path: '/notes', component: page, meta: { wideContent: true } },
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
          GlobalTagDrawer: true,
          GlobalSnackbar: true,
          // VMain 依赖 Vuetify 布局上下文，单测里替换为桩组件避免注入缺失；
          // 桩需渲染默认插槽，才能断言 .app-content 上的宽屏 class。
          VMain: { template: '<main><slot /></main>' },
        },
      },
    })
    const uiStore = useUiStore()
    const quickAdd = wrapper.findComponent(GlobalQuickAdd)
    expect(wrapper.findComponent(GlobalTagDrawer).exists()).toBe(true)
    expect(wrapper.findComponent(AppNavigationDrawer).props('items')).toEqual([
      { title: 'nav.home', to: '/' },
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
    expect(router.currentRoute.value.query['date']).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    uiStore.closeStickyNotes()
    wrapper.findComponent(AppNavigationDrawer).vm.$emit('action', 'sticky-notes')
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    uiStore.closeStickyNotes()
    wrapper.findComponent(AppBottomNavigation).vm.$emit('action', 'unknown')
    expect(uiStore.stickyNoteDrawerOpen).toBe(false)

    // 宽屏路由带 app-content-wide，普通路由不带；来回切换后 class 正确增删。
    expect(wrapper.get('.app-content').classes()).not.toContain('app-content-wide')
    await router.push('/notes')
    await nextTick()
    expect(wrapper.get('.app-content').classes()).toContain('app-content-wide')
    await router.push('/')
    await nextTick()
    expect(wrapper.get('.app-content').classes()).not.toContain('app-content-wide')
    wrapper.unmount()
  })
})
