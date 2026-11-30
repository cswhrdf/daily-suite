import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, it, vi } from 'vitest'

import HomeView from '@/views/HomeView.vue'

import { dashboardFixture } from '../fixtures/dashboard'
import { componentAxeOptions, expectNoA11yViolations } from './axe-helper'
beforeEach(() => {
  void allure.epic('聚合与搜索')
  void allure.feature('a11y/HomeView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({ fetchDashboard: vi.fn() }))

vi.mock('@/api/dashboard', () => ({ fetchDashboard: mocks.fetchDashboard }))

/**
 * 组件级 a11y 冒烟：把真实组件挂到 document 上再跑 axe，
 * 保证渲染结果（含 Vuetify 生成的 ARIA 结构）满足规则集。
 */
describe('HomeView 可访问性', () => {
  it('渲染结果无 axe 违规', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    mocks.fetchDashboard.mockResolvedValue(dashboardFixture())
    const wrapper = mount(HomeView, {
      global: {
        // Vuetify 与 i18n 由全局 setup 注入，这里补充首页 Store 依赖。
        plugins: [pinia],
      },
      // axe 只能扫描挂载在 document 上的节点，默认的游离容器会被跳过。
      attachTo: document.body,
    })
    await flushPromises()

    try {
      await expectNoA11yViolations(wrapper.element as Element, componentAxeOptions)
    } finally {
      wrapper.unmount()
    }
  })
})
