import { isMacPlatform } from '@/utils/platform'

/** 快捷键规格：可见文案与 aria-keyshortcuts 共用同一份键位定义。 */
export interface ShortcutSpec {
  readonly id: string
  readonly key: string
  readonly mod: boolean
  readonly alt?: boolean
  readonly shift?: boolean
}

export const SHORTCUTS = {
  globalSearch: { id: 'globalSearch', key: 'K', mod: true },
  // 笔记页搜索避开全局搜索的 Ctrl/Cmd+K，改用 VS Code 风格的「查找」组合。
  notesSearch: { id: 'notesSearch', key: 'F', mod: true, shift: true },
  // 浏览器保留 Ctrl/Cmd+N（新建窗口/标签页），加 Alt 避免被浏览器抢走。
  notesNew: { id: 'notesNew', key: 'N', mod: true, alt: true },
  noteOpen: { id: 'noteOpen', key: 'Enter', mod: false },
  folderToggle: { id: 'folderToggle', key: 'Space', mod: false },
  rename: { id: 'rename', key: 'F2', mod: false },
  saveNote: { id: 'saveNote', key: 'S', mod: true },
  stickySubmit: { id: 'stickySubmit', key: 'Enter', mod: true },
  tagSubmit: { id: 'tagSubmit', key: 'Enter', mod: true },
} as const satisfies Record<string, ShortcutSpec>

/** 当前平台的修饰键展示文本，沿用既有 `isMacPlatform` 探测口径。 */
export function modifierLabel(): string {
  return isMacPlatform() ? '⌘' : 'Ctrl'
}

/** 可见快捷键文案：macOS 使用 ⌘，其余平台使用 Ctrl；Alt 与 Shift 保持通用写法。 */
export function formatShortcut(spec: ShortcutSpec): string {
  const parts: string[] = []
  if (spec.mod) {
    parts.push(modifierLabel())
  }
  if (spec.alt === true) {
    parts.push('Alt')
  }
  if (spec.shift === true) {
    parts.push('Shift')
  }
  parts.push(spec.key)
  return parts.join(' + ')
}

/** 生成单个平台修饰键组合的 WAI-ARIA 写法。 */
function ariaCombo(spec: ShortcutSpec, primary: 'Control' | 'Meta'): string {
  const parts: string[] = []
  if (spec.mod) {
    parts.push(primary)
  }
  if (spec.alt === true) {
    parts.push('Alt')
  }
  if (spec.shift === true) {
    parts.push('Shift')
  }
  parts.push(spec.key)
  return parts.join('+')
}

/** WAI-ARIA 快捷键标注：修饰组合平台无关地双写 Control 与 Meta。 */
export function ariaKeyshortcuts(...specs: ShortcutSpec[]): string {
  return specs
    .map((spec) =>
      spec.mod
        ? `${ariaCombo(spec, 'Control')} ${ariaCombo(spec, 'Meta')}`
        : ariaCombo(spec, 'Control'),
    )
    .join(' ')
}

/**
 * 判断键盘事件是否命中带修饰键的快捷键。
 *
 * 忽略输入法组合、长按重复与不纯修饰组合，避免抢占浏览器或系统按键；
 * Alt / Shift 是否可作为组合的一部分由规格显式声明。
 */
export function matchesModShortcut(event: KeyboardEvent, spec: ShortcutSpec): boolean {
  const legacyKeyCode = (event as unknown as { keyCode?: number }).keyCode
  if (!spec.mod || event.isComposing || legacyKeyCode === 229 || event.repeat) {
    return false
  }
  if (event.key.toLowerCase() !== spec.key.toLowerCase()) {
    return false
  }
  const mac = isMacPlatform()
  const primary = mac ? event.metaKey : event.ctrlKey
  const secondary = mac ? event.ctrlKey : event.metaKey
  return (
    primary &&
    !secondary &&
    event.altKey === (spec.alt ?? false) &&
    event.shiftKey === (spec.shift ?? false)
  )
}

/**
 * 判断键盘事件是否命中无修饰键的单键快捷键（如 F2）。
 *
 * 带任意修饰键、输入法组合或长按重复一律不命中，交给浏览器保留行为。
 */
export function matchesPlainShortcut(event: KeyboardEvent, spec: ShortcutSpec): boolean {
  const legacyKeyCode = (event as unknown as { keyCode?: number }).keyCode
  if (spec.mod || event.isComposing || legacyKeyCode === 229 || event.repeat) {
    return false
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return false
  }
  return event.key.toLowerCase() === spec.key.toLowerCase()
}

/** 事件目标是否位于行内标题输入框内（快捷键捕获但不动作的例外）。 */
export function isInlineTitleTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element && target.closest('[data-shortcut-guard="inline-title"]') !== null
  )
}

/** 页面是否存在阻塞型浮层（对话框或菜单）；snackbar 等非阻塞提示不算。 */
export function hasBlockingOverlay(root: ParentNode = document): boolean {
  return (
    root.querySelector('.v-overlay--active [role="dialog"], .v-overlay--active [role="menu"]') !==
    null
  )
}

/** 快捷键命中后是否应被抑制：阻塞浮层或行内标题输入框聚焦时不执行业务动作。 */
export function shouldIgnoreShortcut(event: KeyboardEvent, root: ParentNode = document): boolean {
  return hasBlockingOverlay(root) || isInlineTitleTarget(event.target)
}
