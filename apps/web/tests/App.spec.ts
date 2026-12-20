import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import App from '@/App.vue'
import { setAccessToken } from '@/api/token'
import GlobalQuickAdd from '@/components/global/GlobalQuickAdd.vue'
import vuetify from '@/plugins/vuetify'
import router from '@/router'
import { useUiStore } from '@/stores/ui'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('App')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  setAccessToken(null)
})

describe('App', () => {
  it('渲染 Vuetify 布局并应用主题色', async () => {
    // 首页为受保护路由：先激活 Pinia 并预置内存 Token，
    // 避免守卫在 app.use(pinia) 之前触发，也避免真实刷新请求。
    const pinia = createPinia()
    setActivePinia(pinia)
    setAccessToken('test-access')
    await router.push('/')
    await router.isReady()

    const wrapper = mount(App, {
      global: {
        // Vuetify 与 i18n 由全局 setup 注入，这里仅补充认证状态和路由。
        plugins: [pinia, router],
      },
    })
    await flushPromises()

    // v-app 渲染为 .v-application，证明 Vuetify 组件链路可用。
    expect(wrapper.find('.v-application').exists()).toBe(true)
    expect(wrapper.find('.v-app-bar').exists()).toBe(true)

    // color="primary" 会被 Vuetify 解析为 bg-primary，证明主题 token 生效。
    const primaryButton = wrapper
      .findAll('.v-btn')
      .find((button) => button.classes().includes('bg-primary'))
    expect(primaryButton).toBeDefined()
    expect(primaryButton?.text()).toContain('新建')

    expect(wrapper.find('[data-test="app-header-search"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="app-header-sticky-notes"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="app-header-tags"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="app-header-plugin-settings"]').exists()).toBe(true)
    // 顶栏左侧展示品牌占位与软件名，页面名跟随当前路由。
    expect(wrapper.find('.app-header-logo').text()).toBe('D')
    expect(wrapper.find('.app-header-title').text()).toBe('Daily Suite')
    expect(wrapper.find('.app-header-page').text()).toBe('首页')
    // 便签已从主导航移除，改由顶栏图标唤出全局抽屉。
    expect(
      wrapper
        .find('[data-test="nav-action-sticky-notes"], [data-test="bottom-nav-action-sticky-notes"]')
        .exists(),
    ).toBe(false)
    const navigationLabels = wrapper
      .findAll('[aria-label="主导航"] .v-btn')
      .map((item) => item.attributes('aria-label') ?? item.text())
    expect(navigationLabels).toEqual(['首页', '待办', '笔记', '共享笔记', '日历'])
    await wrapper.get('[data-test="app-header-sticky-notes"]').trigger('click')
    expect(useUiStore().stickyNoteDrawerOpen).toBe(true)
    useUiStore().closeStickyNotes()
    wrapper.findAllComponents(GlobalQuickAdd).at(-1)?.vm.$emit('select', 'sticky-note')
    await flushPromises()
    expect(useUiStore().stickyNoteIntent).toEqual({ focusQuickAdd: true })
    expect(useUiStore().stickyNoteDrawerOpen).toBe(true)
    useUiStore().closeStickyNotes()

    // 自定义主题色来自 createVuetify 配置，而非 Vuetify 默认值。
    const theme = vuetify.theme.themes.value['light']
    expect(theme?.colors.primary).toBe('#1867C0')
    expect(theme?.colors.secondary).toBe('#C2410C')
    expect(theme?.colors['primary-container']).toBe('#DCEAFF')
    expect(theme?.colors['on-primary-container']).toBe('#0C2D4D')
    expect(theme?.colors['secondary-container']).toBe('#FFE7D6')
    expect(theme?.colors['on-secondary-container']).toBe('#571E04')
    expect(theme?.colors.info).toBe('#1867C0')
    expect(vuetify.theme.themes.value['dark']?.colors['on-primary']).toBe('#351505')

    wrapper.unmount()
  })
})
