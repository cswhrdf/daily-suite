import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ShortcutKeys from '@/components/shared/ShortcutKeys.vue'
import { COMMON_SHORTCUTS, SHORTCUTS } from '@/utils/shortcuts'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('components/ShortcutKeys')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubPlatform(mac: boolean): void {
  vi.stubGlobal('navigator', { platform: mac ? 'MacIntel' : 'Win32' })
}

describe('ShortcutKeys', () => {
  it('默认模式按平台拆分修饰键与主键，仅在修饰键组与主键之间渲染加号', () => {
    stubPlatform(false)
    const wrapper = mount(ShortcutKeys, {
      props: {
        specs: [SHORTCUTS.notesNew, SHORTCUTS.rename, COMMON_SHORTCUTS.tabShift],
      },
    })
    expect(wrapper.attributes('role')).toBe('presentation')
    expect(wrapper.attributes('aria-hidden')).toBe('true')
    expect(wrapper.findAll('kbd').map((key) => key.text())).toEqual([
      'Ctrl',
      'Alt',
      'N',
      'F2',
      'Shift',
      'Tab',
    ])
    expect(wrapper.findAll('.shortcut-keys-plus').map((plus) => plus.text())).toEqual(['+', '+'])

    stubPlatform(true)
    const mac = mount(ShortcutKeys, {
      props: { specs: [SHORTCUTS.notesSearch] },
    })
    expect(mac.findAll('kbd').map((key) => key.text())).toEqual(['⌘', '⇧', 'F'])
  })

  it('紧凑模式按规格输出无空格键位文本', () => {
    stubPlatform(false)
    const wrapper = mount(ShortcutKeys, {
      props: { compact: true, specs: [SHORTCUTS.notesNew, SHORTCUTS.shortcutsPanel] },
    })
    expect(wrapper.classes()).toContain('shortcut-keys-compact')
    expect(wrapper.findAll('.shortcut-key').map((key) => key.text())).toEqual([
      'Ctrl+Alt+N',
      'Ctrl+/',
    ])

    stubPlatform(true)
    const mac = mount(ShortcutKeys, {
      props: { compact: true, specs: [SHORTCUTS.notesNew] },
    })
    expect(mac.text()).toBe('⌘⌥N')
  })
})
