import { onBeforeUnmount, onMounted } from 'vue'

import { matchesModShortcut, type ShortcutSpec } from '@/utils/shortcuts'

export interface UseShortcutOptions {
  /** 返回 false 时跳过本次按键处理（不拦截、不动作）。 */
  enabled?: () => boolean
}

/**
 * 在 window 上绑定一组带修饰键的快捷键。
 *
 * 命中后统一 preventDefault，再交给业务处理器决定是否抑制动作；
 * 未命中不拦截浏览器默认行为。
 */
export function useShortcut(
  specs: readonly ShortcutSpec[],
  handler: (event: KeyboardEvent, spec: ShortcutSpec) => void,
  options: UseShortcutOptions = {},
): void {
  function onKeydown(event: KeyboardEvent): void {
    if (options.enabled !== undefined && !options.enabled()) {
      return
    }
    const matched = specs.find((spec) => matchesModShortcut(event, spec))
    if (matched === undefined) {
      return
    }
    event.preventDefault()
    handler(event, matched)
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
  })
}
