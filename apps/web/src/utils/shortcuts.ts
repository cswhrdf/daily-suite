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
  shortcutsPanel: { id: 'shortcutsPanel', key: '/', mod: true },
  // 笔记页搜索避开全局搜索的 Ctrl/Cmd+K，改用 VS Code 风格的「查找」组合。
  notesSearch: { id: 'notesSearch', key: 'F', mod: true, shift: true },
  // 浏览器保留 Ctrl/Cmd+N（新建窗口/标签页），加 Alt 避免被浏览器抢走。
  notesNew: { id: 'notesNew', key: 'N', mod: true, alt: true },
  // 与新建笔记保持 Alt 修饰，避免被浏览器或系统菜单占用。
  notesNewFolder: { id: 'notesNewFolder', key: 'F', mod: true, alt: true },
  noteOpen: { id: 'noteOpen', key: 'Enter', mod: false },
  folderToggle: { id: 'folderToggle', key: 'Space', mod: false },
  tocToggle: { id: 'tocToggle', key: 'O', mod: true, alt: true },
  rename: { id: 'rename', key: 'F2', mod: false },
  saveNote: { id: 'saveNote', key: 'S', mod: true },
  stickySubmit: { id: 'stickySubmit', key: 'Enter', mod: true },
  tagSubmit: { id: 'tagSubmit', key: 'Enter', mod: true },
} as const satisfies Record<string, ShortcutSpec>

/** 业务快捷键 id；当前页快捷键注册表、面板目录都以它为准。 */
export type ShortcutId = keyof typeof SHORTCUTS

/** 快捷键面板分组；业务快捷键的 scope 与所属分组一致。 */
export type ShortcutGroupId = 'global' | 'page' | 'overlay' | 'common'

/** 可注册作用域；通用交互只在面板展示，不参与注册。 */
export type ShortcutScope = Exclude<ShortcutGroupId, 'common'>

/** 仅用于面板说明的通用交互键位，不绑定任何业务监听。 */
export const COMMON_SHORTCUTS = {
  esc: { id: 'esc', key: 'Esc', mod: false },
  tab: { id: 'tab', key: 'Tab', mod: false },
  tabShift: { id: 'tabShift', key: 'Tab', mod: false, shift: true },
} as const satisfies Record<string, ShortcutSpec>

/** 面板展示元数据；键位仍以 `SHORTCUTS` 为事实来源。 */
export interface ShortcutCatalogEntry {
  readonly specs: readonly ShortcutSpec[]
  readonly labelKey: string
  readonly scopeKey?: string
  readonly group: ShortcutGroupId
}

/** 面板目录 id（含仅展示的通用交互）。 */
export type ShortcutCatalogId = ShortcutId | 'esc' | 'tab'

/** 面板目录：按面板展示顺序声明，登记 id 通过它补全动作名、分组与作用域说明。 */
export const SHORTCUT_CATALOG: Record<ShortcutCatalogId, ShortcutCatalogEntry> = {
  globalSearch: {
    specs: [SHORTCUTS.globalSearch],
    labelKey: 'shortcuts.actions.globalSearch',
    group: 'global',
  },
  shortcutsPanel: {
    specs: [SHORTCUTS.shortcutsPanel],
    labelKey: 'shortcuts.actions.shortcutsPanel',
    group: 'global',
  },
  notesSearch: {
    specs: [SHORTCUTS.notesSearch],
    labelKey: 'shortcuts.actions.notesSearch',
    group: 'page',
  },
  notesNew: {
    specs: [SHORTCUTS.notesNew],
    labelKey: 'shortcuts.actions.notesNew',
    group: 'page',
  },
  notesNewFolder: {
    specs: [SHORTCUTS.notesNewFolder],
    labelKey: 'shortcuts.actions.notesNewFolder',
    group: 'page',
  },
  saveNote: {
    specs: [SHORTCUTS.saveNote],
    labelKey: 'shortcuts.actions.saveNote',
    scopeKey: 'shortcuts.scope.editor',
    group: 'page',
  },
  rename: {
    specs: [SHORTCUTS.rename],
    labelKey: 'shortcuts.actions.rename',
    group: 'page',
  },
  noteOpen: {
    specs: [SHORTCUTS.noteOpen],
    labelKey: 'shortcuts.actions.noteOpen',
    scopeKey: 'shortcuts.scope.row',
    group: 'page',
  },
  folderToggle: {
    specs: [SHORTCUTS.folderToggle],
    labelKey: 'shortcuts.actions.folderToggle',
    scopeKey: 'shortcuts.scope.row',
    group: 'page',
  },
  tocToggle: {
    specs: [SHORTCUTS.tocToggle],
    labelKey: 'shortcuts.actions.tocToggle',
    group: 'page',
  },
  stickySubmit: {
    specs: [SHORTCUTS.stickySubmit],
    labelKey: 'shortcuts.actions.stickySubmit',
    scopeKey: 'shortcuts.scope.sticky',
    group: 'overlay',
  },
  tagSubmit: {
    specs: [SHORTCUTS.tagSubmit],
    labelKey: 'shortcuts.actions.tagSubmit',
    scopeKey: 'shortcuts.scope.tags',
    group: 'overlay',
  },
  esc: {
    specs: [COMMON_SHORTCUTS.esc],
    labelKey: 'shortcuts.actions.esc',
    group: 'common',
  },
  tab: {
    specs: [COMMON_SHORTCUTS.tab, COMMON_SHORTCUTS.tabShift],
    labelKey: 'shortcuts.actions.tab',
    group: 'common',
  },
}

/** 按声明顺序返回面板目录条目，供面板稳定排序。 */
export function shortcutCatalogEntries(): readonly (readonly [
  ShortcutCatalogId,
  ShortcutCatalogEntry,
])[] {
  return (Object.keys(SHORTCUT_CATALOG) as ShortcutCatalogId[]).map(
    (id) => [id, SHORTCUT_CATALOG[id]] as const,
  )
}

const SHORTCUT_GROUP_ORDER: readonly ShortcutGroupId[] = ['global', 'page', 'overlay', 'common']

/** 面板分组固定顺序：全局 → 当前页面 → 浮层与表单 → 通用交互。 */
export function orderedShortcutGroups(): readonly ShortcutGroupId[] {
  return SHORTCUT_GROUP_ORDER
}

/** 当前平台的修饰键展示文本，沿用既有 `isMacPlatform` 探测口径。 */
export function modifierLabel(): string {
  return isMacPlatform() ? '⌘' : 'Ctrl'
}

/** 按当前平台返回全部修饰键展示文本；macOS 使用 ⌘ / ⌥ / ⇧，其余平台使用 Ctrl / Alt / Shift。 */
export function shortcutModifierLabels(spec: ShortcutSpec): string[] {
  const mac = isMacPlatform()
  const labels: string[] = []
  if (spec.mod) {
    labels.push(mac ? '⌘' : 'Ctrl')
  }
  if (spec.alt === true) {
    labels.push(mac ? '⌥' : 'Alt')
  }
  if (spec.shift === true) {
    labels.push(mac ? '⇧' : 'Shift')
  }
  return labels
}

/** 可见快捷键文案：修饰键与主键之间以 + 分隔；macOS 修饰键使用符号。 */
export function formatShortcut(spec: ShortcutSpec): string {
  return [...shortcutModifierLabels(spec), spec.key].join(' + ')
}

/** 紧凑快捷键文案：无空格连接，供 tooltip、菜单与面板紧凑展示复用。 */
export function formatShortcutCompact(spec: ShortcutSpec): string {
  const separator = isMacPlatform() ? '' : '+'
  return [...shortcutModifierLabels(spec), spec.key].join(separator)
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
