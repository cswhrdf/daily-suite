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
  const tagDrawerOpen = ref(false)
  const notesSearchFocusToken = ref(0)

  function requestNotesSearchFocus(): void {
    notesSearchFocusToken.value += 1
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
    notesSearchFocusToken,
    requestNotesSearchFocus,
    openStickyNotes,
    closeStickyNotes,
    clearStickyNoteIntent,
    openTags,
    closeTags,
  }
})
