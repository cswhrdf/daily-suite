import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ariaKeyshortcuts,
  formatShortcut,
  formatShortcutCompact,
  hasBlockingOverlay,
  isInlineTitleTarget,
  matchesModShortcut,
  matchesPlainShortcut,
  modifierLabel,
  orderedShortcutGroups,
  SHORTCUT_CATALOG,
  SHORTCUTS,
  shortcutCatalogEntries,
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
  it('按平台格式化可见文案与紧凑文案，并生成平台无关的 aria-keyshortcuts', () => {
    stubPlatform(true)
    expect(modifierLabel()).toBe('⌘')
    expect(formatShortcut(SHORTCUTS.globalSearch)).toBe('⌘ + K')
    expect(formatShortcut(SHORTCUTS.shortcutsPanel)).toBe('⌘ + /')
    expect(formatShortcut(SHORTCUTS.notesNew)).toBe('⌘ + ⌥ + N')
    expect(formatShortcut(SHORTCUTS.notesNewFolder)).toBe('⌘ + ⌥ + F')
    expect(formatShortcut(SHORTCUTS.notesSearch)).toBe('⌘ + ⇧ + F')
    expect(formatShortcut(SHORTCUTS.noteOpen)).toBe('Enter')
    expect(formatShortcutCompact(SHORTCUTS.notesNew)).toBe('⌘⌥N')
    expect(formatShortcutCompact(SHORTCUTS.notesSearch)).toBe('⌘⇧F')
    expect(formatShortcutCompact(SHORTCUTS.shortcutsPanel)).toBe('⌘/')
    expect(formatShortcutCompact(SHORTCUTS.noteOpen)).toBe('Enter')

    stubPlatform(false)
    expect(modifierLabel()).toBe('Ctrl')
    expect(formatShortcut(SHORTCUTS.shortcutsPanel)).toBe('Ctrl + /')
    expect(formatShortcut(SHORTCUTS.notesNew)).toBe('Ctrl + Alt + N')
    expect(formatShortcut(SHORTCUTS.notesNewFolder)).toBe('Ctrl + Alt + F')
    expect(formatShortcut(SHORTCUTS.notesSearch)).toBe('Ctrl + Shift + F')
    expect(formatShortcutCompact(SHORTCUTS.notesNew)).toBe('Ctrl+Alt+N')
    expect(formatShortcutCompact(SHORTCUTS.notesSearch)).toBe('Ctrl+Shift+F')
    expect(formatShortcutCompact(SHORTCUTS.shortcutsPanel)).toBe('Ctrl+/')
    expect(formatShortcutCompact(SHORTCUTS.folderToggle)).toBe('Space')
    expect(ariaKeyshortcuts(SHORTCUTS.globalSearch)).toBe('Control+K Meta+K')
    expect(ariaKeyshortcuts(SHORTCUTS.shortcutsPanel)).toBe('Control+/ Meta+/')
    expect(ariaKeyshortcuts(SHORTCUTS.notesNew)).toBe('Control+Alt+N Meta+Alt+N')
    expect(ariaKeyshortcuts(SHORTCUTS.notesNewFolder)).toBe('Control+Alt+F Meta+Alt+F')
    expect(ariaKeyshortcuts(SHORTCUTS.tocToggle)).toBe('Control+Alt+O Meta+Alt+O')
    expect(ariaKeyshortcuts(SHORTCUTS.notesSearch)).toBe('Control+Shift+F Meta+Shift+F')
    expect(ariaKeyshortcuts(SHORTCUTS.noteOpen, SHORTCUTS.rename)).toBe('Enter F2')
    expect(ariaKeyshortcuts(SHORTCUTS.stickySubmit, SHORTCUTS.tagSubmit)).toBe(
      'Control+Enter Meta+Enter Control+Enter Meta+Enter',
    )
  })

  it('面板目录覆盖全部业务快捷键并按固定分组顺序声明', () => {
    expect(orderedShortcutGroups()).toEqual(['global', 'page', 'overlay', 'common'])
    const catalogIds = Object.keys(SHORTCUT_CATALOG)
    expect(catalogIds).toEqual([
      'globalSearch',
      'shortcutsPanel',
      'notesSearch',
      'notesNew',
      'notesNewFolder',
      'saveNote',
      'rename',
      'noteOpen',
      'folderToggle',
      'tocToggle',
      'stickySubmit',
      'tagSubmit',
      'esc',
      'tab',
    ])
    for (const id of Object.keys(SHORTCUTS)) {
      expect(catalogIds).toContain(id)
    }
    for (const [id, entry] of shortcutCatalogEntries()) {
      expect(entry).toBe(SHORTCUT_CATALOG[id])
      expect(entry.specs.length).toBeGreaterThan(0)
    }
    expect(SHORTCUT_CATALOG.tab.specs.map((spec) => spec.key)).toEqual(['Tab', 'Tab'])
    expect(SHORTCUT_CATALOG.saveNote.scopeKey).toBe('shortcuts.scope.editor')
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

    expect(
      matchesModShortcut(keyEvent({ key: 'n', ctrlKey: true, altKey: true }), SHORTCUTS.notesNew),
    ).toBe(true)
    expect(matchesModShortcut(keyEvent({ key: 'n', ctrlKey: true }), SHORTCUTS.notesNew)).toBe(
      false,
    )
    expect(
      matchesModShortcut(
        keyEvent({ key: 'f', ctrlKey: true, altKey: true }),
        SHORTCUTS.notesNewFolder,
      ),
    ).toBe(true)
    expect(
      matchesModShortcut(
        keyEvent({ key: 'f', ctrlKey: true, shiftKey: true }),
        SHORTCUTS.notesSearch,
      ),
    ).toBe(true)
    expect(matchesModShortcut(keyEvent({ key: 'f', ctrlKey: true }), SHORTCUTS.notesSearch)).toBe(
      false,
    )
    expect(
      matchesModShortcut(keyEvent({ key: '/', ctrlKey: true }), SHORTCUTS.shortcutsPanel),
    ).toBe(true)
    expect(
      matchesModShortcut(keyEvent({ key: '/', ctrlKey: false }), SHORTCUTS.shortcutsPanel),
    ).toBe(false)

    stubPlatform(true)
    expect(matchesModShortcut(keyEvent({ key: 'k', metaKey: true }), SHORTCUTS.globalSearch)).toBe(
      true,
    )
    expect(matchesModShortcut(keyEvent({ key: 'k', ctrlKey: true }), SHORTCUTS.globalSearch)).toBe(
      false,
    )
    expect(
      matchesModShortcut(keyEvent({ key: 'n', metaKey: true, altKey: true }), SHORTCUTS.notesNew),
    ).toBe(true)
  })

  it('仅匹配无修饰键的单键快捷键，并忽略带修饰键、输入法与长按重复', () => {
    expect(matchesPlainShortcut(keyEvent({ key: 'F2' }), SHORTCUTS.rename)).toBe(true)
    expect(matchesPlainShortcut(keyEvent({ key: 'f2' }), SHORTCUTS.rename)).toBe(true)
    expect(matchesPlainShortcut(keyEvent({ key: 'F2', repeat: true }), SHORTCUTS.rename)).toBe(
      false,
    )
    expect(matchesPlainShortcut(keyEvent({ key: 'F2', isComposing: true }), SHORTCUTS.rename)).toBe(
      false,
    )
    expect(matchesPlainShortcut(keyEvent({ key: 'F2', keyCode: 229 }), SHORTCUTS.rename)).toBe(
      false,
    )
    expect(matchesPlainShortcut(keyEvent({ key: 'F2', ctrlKey: true }), SHORTCUTS.rename)).toBe(
      false,
    )
    expect(matchesPlainShortcut(keyEvent({ key: 'F2', metaKey: true }), SHORTCUTS.rename)).toBe(
      false,
    )
    expect(matchesPlainShortcut(keyEvent({ key: 'F2', altKey: true }), SHORTCUTS.rename)).toBe(
      false,
    )
    expect(matchesPlainShortcut(keyEvent({ key: 'F2', shiftKey: true }), SHORTCUTS.rename)).toBe(
      false,
    )
    expect(matchesPlainShortcut(keyEvent({ key: 'F3' }), SHORTCUTS.rename)).toBe(false)
    expect(
      matchesPlainShortcut(keyEvent({ key: 'k', ctrlKey: true }), SHORTCUTS.globalSearch),
    ).toBe(false)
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
