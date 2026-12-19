import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useUiStore } from '@/stores/ui'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('stores/ui')
  void allure.layer('unit')
  void allure.severity('normal')
})

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('UI Store', () => {
  it('打开便签抽屉时保存一次性意图，关闭时同时清理', () => {
    const store = useUiStore()
    expect(store.stickyNoteDrawerOpen).toBe(false)
    expect(store.stickyNoteIntent).toBeNull()

    store.openStickyNotes({ focusQuickAdd: true, search: '采购' })
    expect(store.stickyNoteDrawerOpen).toBe(true)
    expect(store.stickyNoteIntent).toEqual({ focusQuickAdd: true, search: '采购' })

    store.clearStickyNoteIntent()
    expect(store.stickyNoteIntent).toBeNull()
    expect(store.stickyNoteDrawerOpen).toBe(true)

    store.openStickyNotes({ search: '维修' })
    store.closeStickyNotes()
    expect(store.stickyNoteDrawerOpen).toBe(false)
    expect(store.stickyNoteIntent).toBeNull()
  })

  it('无意图打开会替换旧意图，且不会跨 Store 修改便签状态', () => {
    const store = useUiStore()
    store.openStickyNotes({ focusQuickAdd: true })
    store.openStickyNotes()

    expect(store.stickyNoteDrawerOpen).toBe(true)
    expect(store.stickyNoteIntent).toBeNull()
  })

  it('每次请求笔记搜索聚焦都会推进一次性 token', () => {
    const store = useUiStore()
    expect(store.notesSearchFocusToken).toBe(0)

    store.requestNotesSearchFocus()
    expect(store.notesSearchFocusToken).toBe(1)
    store.requestNotesSearchFocus()
    expect(store.notesSearchFocusToken).toBe(2)
  })
})
