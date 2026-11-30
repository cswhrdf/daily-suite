import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppBackToTop from '@/components/shared/AppBackToTop.vue'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('components/AppBackToTop')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  setScrollY(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** happy-dom 的 window.scrollY 是只读 getter，测试里用自有属性覆写模拟滚动位置。 */
function setScrollY(value: number): void {
  Object.defineProperty(window, 'scrollY', { configurable: true, value })
}

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches })),
  )
}

describe('AppBackToTop', () => {
  it('页面越过阈值后显示按钮，平滑回顶并在卸载时移除监听', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const remove = vi.spyOn(window, 'removeEventListener')
    stubReducedMotion(false)
    const wrapper = mount(AppBackToTop)
    expect(wrapper.find('[data-test="back-to-top"]').exists()).toBe(false)

    setScrollY(600)
    window.dispatchEvent(new Event('scroll'))
    await wrapper.vm.$nextTick()
    const button = wrapper.find('[data-test="back-to-top"]')
    expect(button.attributes('aria-label')).toBe('回到顶部')
    expect(button.text()).toContain('回到顶部')
    expect(button.html()).toContain('mdi-arrow-up')
    expect(button.classes()).toContain('v-btn--block')
    expect(button.classes()).not.toContain('app-back-to-top-contained')
    await button.trigger('click')
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })

    setScrollY(100)
    window.dispatchEvent(new Event('scroll'))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="back-to-top"]').exists()).toBe(false)
    wrapper.unmount()
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function))
  })

  it('挂载时恢复滚动位置可见性，减少动态效果偏好下直接回顶', async () => {
    setScrollY(500)
    stubReducedMotion(true)
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const wrapper = mount(AppBackToTop, { props: { threshold: 400 } })
    // onMounted 里更新响应式状态后需要等一次渲染刷新才能查到按钮。
    await wrapper.vm.$nextTick()
    const button = wrapper.find('[data-test="back-to-top"]')
    expect(button.exists()).toBe(true)
    await button.trigger('click')
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' })
    wrapper.unmount()
  })

  it('传入列容器时切换监听目标，只滚动该容器', async () => {
    stubReducedMotion(false)
    const windowScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const target = document.createElement('div')
    const targetScroll = vi.fn()
    Object.defineProperty(target, 'scrollTop', { configurable: true, value: 0, writable: true })
    Object.defineProperty(target, 'scrollTo', { configurable: true, value: targetScroll })
    const remove = vi.spyOn(target, 'removeEventListener')
    const wrapper = mount(AppBackToTop, { props: { target: null, threshold: 400 } })
    await wrapper.setProps({ target })

    target.scrollTop = 600
    target.dispatchEvent(new Event('scroll'))
    await wrapper.vm.$nextTick()
    const button = wrapper.find('[data-test="back-to-top"]')
    expect(button.classes()).toContain('app-back-to-top-contained')
    await button.trigger('click')
    expect(targetScroll).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
    expect(windowScroll).not.toHaveBeenCalled()

    target.scrollTop = 100
    target.dispatchEvent(new Event('scroll'))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="back-to-top"]').exists()).toBe(false)
    wrapper.unmount()
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function))
  })
})
