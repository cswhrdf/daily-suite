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

  it('每次请求行内重命名都会推进 token，清空请求只移除匹配 token 或无条件清空', () => {
    const store = useUiStore()
    expect(store.notesRenameRequest).toBeNull()

    const first = store.requestNotesRename('note', 1)
    expect(store.notesRenameRequest).toEqual({ type: 'note', id: 1, token: first })

    const second = store.requestNotesRename('folder', 2)
    expect(second).toBeGreaterThan(first)
    store.clearNotesRenameRequest(first)
    expect(store.notesRenameRequest).toMatchObject({ type: 'folder', id: 2, token: second })

    store.clearNotesRenameRequest(second)
    expect(store.notesRenameRequest).toBeNull()

    store.requestNotesRename('note', 3)
    store.clearNotesRenameRequest()
    expect(store.notesRenameRequest).toBeNull()
  })

  it('快捷键登记按 id 与 scope 幂等去重，且注销只影响指定作用域', () => {
    const store = useUiStore()
    expect(store.registeredShortcuts).toEqual([])

    store.registerShortcuts(['globalSearch', 'shortcutsPanel'], 'global')
    store.registerShortcuts(['globalSearch'], 'global')
    store.registerShortcuts(['globalSearch'], 'page')
    expect(store.registeredShortcuts).toEqual([
      { id: 'globalSearch', scope: 'global' },
      { id: 'shortcutsPanel', scope: 'global' },
      { id: 'globalSearch', scope: 'page' },
    ])

    store.unregisterShortcuts(['globalSearch'], 'global')
    expect(store.registeredShortcuts).toEqual([
      { id: 'shortcutsPanel', scope: 'global' },
      { id: 'globalSearch', scope: 'page' },
    ])

    // 注销未登记的条目保持原数组不变。
    const before = store.registeredShortcuts
    store.unregisterShortcuts(['rename'], 'page')
    expect(store.registeredShortcuts).toBe(before)

    store.unregisterShortcuts(['globalSearch', 'shortcutsPanel'], 'global')
    store.unregisterShortcuts(['globalSearch'], 'page')
    expect(store.registeredShortcuts).toEqual([])
  })
})
