import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ariaKeyshortcuts,
  formatShortcut,
  hasBlockingOverlay,
  isInlineTitleTarget,
  matchesModShortcut,
  modifierLabel,
  SHORTCUTS,
  shouldIgnoreShortcut,
} from '@/utils/shortcuts'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('utils/shortcuts')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function stubPlatform(mac: boolean): void {
  vi.stubGlobal('navigator', { platform: mac ? 'MacIntel' : 'Win32' })
}

interface KeyEventOverrides {
  key?: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  keyCode?: number
  repeat?: boolean
  target?: EventTarget | null
}

function keyEvent(overrides: KeyEventOverrides = {}): KeyboardEvent {
  return {
    key: 'k',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: 75,
    repeat: false,
    ...overrides,
  } as unknown as KeyboardEvent
}

function inlineTitleInput(): HTMLInputElement {
  const container = document.createElement('div')
  container.dataset['shortcutGuard'] = 'inline-title'
  const input = document.createElement('input')
  container.append(input)
  document.body.append(container)
  return input
}

describe('快捷键文案与 aria 标注', () => {
  it('按平台格式化可见文案，并生成平台无关的 aria-keyshortcuts', () => {
    stubPlatform(true)
    expect(modifierLabel()).toBe('⌘')
    expect(formatShortcut(SHORTCUTS.globalSearch)).toBe('⌘ + K')
    expect(formatShortcut(SHORTCUTS.noteOpen)).toBe('Enter')

    stubPlatform(false)
    expect(modifierLabel()).toBe('Ctrl')
    expect(formatShortcut(SHORTCUTS.notesNew)).toBe('Ctrl + N')
    expect(ariaKeyshortcuts(SHORTCUTS.globalSearch)).toBe('Control+K Meta+K')
    expect(ariaKeyshortcuts(SHORTCUTS.noteOpen, SHORTCUTS.rename)).toBe('Enter F2')
    expect(ariaKeyshortcuts(SHORTCUTS.stickySubmit)).toBe('Control+Enter Meta+Enter')
  })
})

describe('快捷键匹配与抑制规则', () => {
  it('仅匹配当前平台的纯净修饰键组合，并忽略输入法、长按与非法键位', () => {
    stubPlatform(false)
    expect(matchesModShortcut(keyEvent({ key: 'k', ctrlKey: true }), SHORTCUTS.globalSearch)).toBe(
      true,
    )
    expect(matchesModShortcut(keyEvent({ key: 'K', ctrlKey: true }), SHORTCUTS.globalSearch)).toBe(
      true,
    )
    expect(matchesModShortcut(keyEvent({ key: 'Enter' }), SHORTCUTS.noteOpen)).toBe(false)
    expect(
      matchesModShortcut(
        keyEvent({ key: 'k', ctrlKey: true, isComposing: true }),
        SHORTCUTS.globalSearch,
      ),
    ).toBe(false)
    expect(
      matchesModShortcut(
        keyEvent({ key: 'k', ctrlKey: true, keyCode: 229 }),
        SHORTCUTS.globalSearch,
      ),
    ).toBe(false)
    expect(
      matchesModShortcut(
        keyEvent({ key: 'k', ctrlKey: true, repeat: true }),
        SHORTCUTS.globalSearch,
      ),
    ).toBe(false)
    expect(matchesModShortcut(keyEvent({ key: 'x', ctrlKey: true }), SHORTCUTS.globalSearch)).toBe(
      false,
    )
    expect(
      matchesModShortcut(
        keyEvent({ key: 'k', ctrlKey: true, metaKey: true }),
        SHORTCUTS.globalSearch,
      ),
    ).toBe(false)
    expect(
      matchesModShortcut(
        keyEvent({ key: 'k', ctrlKey: true, altKey: true }),
        SHORTCUTS.globalSearch,
      ),
    ).toBe(false)
    expect(
      matchesModShortcut(
        keyEvent({ key: 'k', ctrlKey: true, shiftKey: true }),
        SHORTCUTS.globalSearch,
      ),
    ).toBe(false)
    expect(matchesModShortcut(keyEvent({ key: 'k', metaKey: true }), SHORTCUTS.globalSearch)).toBe(
      false,
    )

    stubPlatform(true)
    expect(matchesModShortcut(keyEvent({ key: 'k', metaKey: true }), SHORTCUTS.globalSearch)).toBe(
      true,
    )
    expect(matchesModShortcut(keyEvent({ key: 'k', ctrlKey: true }), SHORTCUTS.globalSearch)).toBe(
      false,
    )
  })

  it('识别行内标题输入框目标与阻塞型浮层，并组合成抑制判断', () => {
    expect(isInlineTitleTarget(null)).toBe(false)
    expect(isInlineTitleTarget(document.body)).toBe(false)
    const input = inlineTitleInput()
    expect(isInlineTitleTarget(input)).toBe(true)
    expect(isInlineTitleTarget(input.parentElement)).toBe(true)

    const event = keyEvent({ target: document.body })
    expect(shouldIgnoreShortcut(event)).toBe(false)

    const inlineEvent = keyEvent({ target: input })
    expect(shouldIgnoreShortcut(inlineEvent)).toBe(true)

    const overlay = document.createElement('div')
    overlay.className = 'v-overlay--active'
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    overlay.append(dialog)
    document.body.append(overlay)
    expect(hasBlockingOverlay()).toBe(true)
    expect(shouldIgnoreShortcut(event)).toBe(true)

    const snackbarOverlay = document.createElement('div')
    snackbarOverlay.className = 'v-overlay--active'
    snackbarOverlay.innerHTML = '<div role="status"></div>'
    overlay.replaceWith(snackbarOverlay)
    expect(hasBlockingOverlay()).toBe(false)
    expect(shouldIgnoreShortcut(event)).toBe(false)

    const menuRoot = document.createElement('div')
    menuRoot.innerHTML = '<div class="v-overlay--active"><div role="menu"></div></div>'
    expect(hasBlockingOverlay(menuRoot)).toBe(true)
    expect(shouldIgnoreShortcut(inlineEvent, menuRoot)).toBe(true)
    expect(shouldIgnoreShortcut(event, document.createElement('div'))).toBe(false)
  })
})
