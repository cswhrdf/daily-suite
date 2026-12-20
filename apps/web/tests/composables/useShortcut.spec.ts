import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import { useShortcut, type UseShortcutOptions } from '@/composables/useShortcut'
import { useUiStore } from '@/stores/ui'
import { SHORTCUTS, type ShortcutSpec } from '@/utils/shortcuts'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('composables/useShortcut')
  void allure.layer('unit')
  void allure.severity('normal')
})

function mountShortcut(
  handler: (event: KeyboardEvent, spec: ShortcutSpec) => void,
  options?: UseShortcutOptions,
): ReturnType<typeof mount> {
  const component = defineComponent({
    setup() {
      useShortcut([SHORTCUTS.globalSearch], handler, options)
      return () => h('div')
    },
  })
  return mount(component)
}

function press(init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'k',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  window.dispatchEvent(event)
  return event
}

describe('useShortcut', () => {
  it('挂载时绑定 window 监听，命中后阻止默认行为并交给处理器，卸载后解绑', () => {
    const handler = vi.fn()
    const wrapper = mountShortcut(handler)

    const matched = press()
    expect(matched.defaultPrevented).toBe(true)
    expect(handler).toHaveBeenCalledWith(matched, SHORTCUTS.globalSearch)

    const unmatched = press({ key: 'x' })
    expect(unmatched.defaultPrevented).toBe(false)
    expect(handler).toHaveBeenCalledTimes(1)

    wrapper.unmount()
    press()
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('enabled 返回 false 时不拦截也不调用处理器', () => {
    let enabled = false
    const handler = vi.fn()
    const wrapper = mountShortcut(handler, { enabled: () => enabled })

    const disabledEvent = press()
    expect(disabledEvent.defaultPrevented).toBe(false)
    expect(handler).not.toHaveBeenCalled()

    enabled = true
    const enabledEvent = press()
    expect(enabledEvent.defaultPrevented).toBe(true)
    expect(handler).toHaveBeenCalledWith(enabledEvent, SHORTCUTS.globalSearch)
    wrapper.unmount()
  })

  it('传入 register 时挂载即登记、卸载自动注销', () => {
    setActivePinia(createPinia())
    const uiStore = useUiStore()
    const wrapper = mountShortcut(vi.fn(), { register: 'page' })

    expect(uiStore.registeredShortcuts).toEqual([{ id: 'globalSearch', scope: 'page' }])
    wrapper.unmount()
    expect(uiStore.registeredShortcuts).toEqual([])
  })
})
