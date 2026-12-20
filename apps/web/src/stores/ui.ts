import { defineStore } from 'pinia'
import { ref } from 'vue'

import type { ShortcutId, ShortcutScope } from '@/utils/shortcuts'

export interface StickyNoteIntent {
  focusQuickAdd?: boolean
  search?: string
}

export interface NotesRenameRequest {
  type: 'note' | 'folder'
  id: number
  token: number
}

/** 已登记的业务快捷键及其作用域，供快捷键面板实时读取当前页面能力。 */
export interface RegisteredShortcut {
  readonly id: ShortcutId
  readonly scope: ShortcutScope
}

/** 全局界面状态；只保存展示开关、一次性打开意图与快捷键登记表。 */
export const useUiStore = defineStore('ui', () => {
  const stickyNoteDrawerOpen = ref(false)
  const stickyNoteIntent = ref<StickyNoteIntent | null>(null)
  const tagDrawerOpen = ref(false)
  const notesRenameRequest = ref<NotesRenameRequest | null>(null)
  const registeredShortcuts = ref<RegisteredShortcut[]>([])
  let renameToken = 0

  /** 按 id + scope 幂等登记快捷键，重复登记不会产生重复条目。 */
  function registerShortcuts(ids: readonly ShortcutId[], scope: ShortcutScope): void {
    const existing = new Set(registeredShortcuts.value.map((item) => `${item.scope}:${item.id}`))
    const additions = ids
      .filter((id) => !existing.has(`${scope}:${id}`))
      .map((id) => ({ id, scope }))
    if (additions.length > 0) {
      registeredShortcuts.value = [...registeredShortcuts.value, ...additions]
    }
  }

  /** 只移除指定 scope 下已登记的条目，其余 scope 的登记保持不变。 */
  function unregisterShortcuts(ids: readonly ShortcutId[], scope: ShortcutScope): void {
    const removing = new Set(ids.map((id) => `${scope}:${id}`))
    const next = registeredShortcuts.value.filter(
      (item) => !removing.has(`${item.scope}:${item.id}`),
    )
    if (next.length !== registeredShortcuts.value.length) {
      registeredShortcuts.value = next
    }
  }

  /** 请求笔记树中的某一行进入行内重命名，每次请求生成新 token 触发对应行。 */
  function requestNotesRename(type: NotesRenameRequest['type'], id: number): number {
    renameToken += 1
    notesRenameRequest.value = { type, id, token: renameToken }
    return renameToken
  }

  /** 消费完一次性重命名请求后清空，避免残留到后续挂载的行。 */
  function clearNotesRenameRequest(token?: number): void {
    if (token === undefined || notesRenameRequest.value?.token === token) {
      notesRenameRequest.value = null
    }
  }

  function openStickyNotes(intent?: StickyNoteIntent): void {
    stickyNoteIntent.value = intent === undefined ? null : { ...intent }
    stickyNoteDrawerOpen.value = true
    // 两个抽屉共用右侧位置，互斥打开，避免叠在一起。
    tagDrawerOpen.value = false
  }

  function closeStickyNotes(): void {
    stickyNoteDrawerOpen.value = false
    stickyNoteIntent.value = null
  }

  function clearStickyNoteIntent(): void {
    stickyNoteIntent.value = null
  }

  function openTags(): void {
    tagDrawerOpen.value = true
    // 便签抽屉连同一次性意图一起关闭，保证两个抽屉不会同时展开。
    stickyNoteDrawerOpen.value = false
    stickyNoteIntent.value = null
  }

  function closeTags(): void {
    tagDrawerOpen.value = false
  }

  return {
    stickyNoteDrawerOpen,
    stickyNoteIntent,
    tagDrawerOpen,
    notesRenameRequest,
    requestNotesRename,
    clearNotesRenameRequest,
    registeredShortcuts,
    registerShortcuts,
    unregisterShortcuts,
    openStickyNotes,
    closeStickyNotes,
    clearStickyNoteIntent,
    openTags,
    closeTags,
  }
})
