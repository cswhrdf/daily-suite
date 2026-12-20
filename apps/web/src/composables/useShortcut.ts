import { onBeforeUnmount, onMounted } from 'vue'

import { useUiStore } from '@/stores/ui'
import { matchesModShortcut, type ShortcutId, type ShortcutSpec } from '@/utils/shortcuts'

export interface UseShortcutOptions {
  /** 返回 false 时跳过本次按键处理（不拦截、不动作）。 */
  enabled?: () => boolean
  /** 传入时在组件挂载后登记到快捷键面板，卸载时自动注销。 */
  register?: 'global' | 'page' | 'overlay'
}

/**
 * 在 window 上绑定一组带修饰键的快捷键。
 *
 * 命中后统一 preventDefault，再交给业务处理器决定是否抑制动作；
 * 未命中不拦截浏览器默认行为。
 */
export function useShortcut<const Spec extends ShortcutSpec & { readonly id: ShortcutId }>(
  specs: readonly Spec[],
  handler: (event: KeyboardEvent, spec: Spec) => void,
  options: UseShortcutOptions = {},
): void {
  const binding =
    options.register === undefined ? null : { store: useUiStore(), scope: options.register }
  const ids = specs.map((spec) => spec.id)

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
    binding?.store.registerShortcuts(ids, binding.scope)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
    binding?.store.unregisterShortcuts(ids, binding.scope)
  })
}
