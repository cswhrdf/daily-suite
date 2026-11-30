import { defineStore } from 'pinia'
import { ref } from 'vue'

export interface StickyNoteIntent {
  focusQuickAdd?: boolean
  search?: string
}

/** 全局界面状态；只保存展示开关与一次性打开意图。 */
export const useUiStore = defineStore('ui', () => {
  const stickyNoteDrawerOpen = ref(false)
  const stickyNoteIntent = ref<StickyNoteIntent | null>(null)

  function openStickyNotes(intent?: StickyNoteIntent): void {
    stickyNoteIntent.value = intent === undefined ? null : { ...intent }
    stickyNoteDrawerOpen.value = true
  }

  function closeStickyNotes(): void {
    stickyNoteDrawerOpen.value = false
    stickyNoteIntent.value = null
  }

  function clearStickyNoteIntent(): void {
    stickyNoteIntent.value = null
  }

  return {
    stickyNoteDrawerOpen,
    stickyNoteIntent,
    openStickyNotes,
    closeStickyNotes,
    clearStickyNoteIntent,
  }
})
