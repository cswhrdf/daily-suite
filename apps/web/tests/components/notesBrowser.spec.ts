import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'
import NotesBrowser from '@/components/notes/NotesBrowser.vue'
import NotesTreeLevel from '@/components/notes/NotesTreeLevel.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useStylesStore } from '@/stores/styles'

import { copyMarkdownNoteFixtures, folderFixtures } from '../fixtures/entities'
import { at } from '../utils/data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NotesBrowser')
  void allure.layer('unit')
  void allure.severity('normal')
  Object.values(mocks).forEach((mock) => mock.mockReset())
})

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listFolders: vi.fn(),
  move: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  list: mocks.list,
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: mocks.move,
  remove: vi.fn(),
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  getSharedFolders: vi.fn(),
  copyShared: vi.fn(),
}))
vi.mock('@/api/folders', () => ({
  list: mocks.listFolders,
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}))

const TreeStub = defineComponent({
  name: 'NotesTreeLevel',
  props: {
    activeNoteId: { type: null, default: null },
    collapsedFolderIds: { type: Object, default: () => new Set<number>() },
    creating: Boolean,
    dirty: Boolean,
    disabled: Boolean,
    dragging: Boolean,
    entries: { type: Array, default: () => [] },
    folderDraftFocusToken: { type: Number, default: 0 },
    folderDraftOpen: Boolean,
    folderDraftParentId: { type: null, default: null },
    folderDraftSaving: Boolean,
    noteDraftEditing: Boolean,
    noteDraftFolderId: { type: null, default: null },
    noteDraftInvalid: Boolean,
    noteDraftTitle: { type: String, default: '' },
    parentId: { type: null, default: null },
    saving: Boolean,
    selectedFolderId: { type: null, default: null },
  },
  emits: [
    'create-note',
    'drag-start',
    'drag-end',
    'duplicate-note',
    'folder-draft-cancel',
    'folder-draft-commit',
    'move',
    'move-note-to',
    'note-draft-cancel',
    'note-draft-edit',
    'note-renamed',
    'toggle-folder',
  ],
  template: '<div class="notes-tree-stub" />',
})

interface MountedBrowser {
  wrapper: ReturnType<typeof mount<typeof NotesBrowser>>
  store: ReturnType<typeof useNotesStore>
}

async function mountBrowser(
  props: Partial<{
    creating: boolean
    draftFolderId: number | null
    draftTitle: string
    titleEditToken: number
  }> = {},
  data: { notes?: Note[]; folders?: Folder[] } = {},
): Promise<MountedBrowser> {
  const pinia = createPinia()
  setActivePinia(pinia)
  mocks.list.mockResolvedValueOnce(data.notes ?? copyMarkdownNoteFixtures())
  mocks.listFolders.mockResolvedValueOnce(
    data.folders ?? folderFixtures.map((folder) => ({ ...folder })),
  )
  const store = useNotesStore()
  await store.fetchNotes()
  await store.fetchFolders()
  const wrapper = mount(NotesBrowser, {
    attachTo: document.body,
    global: { plugins: [pinia], stubs: { NotesTreeLevel: TreeStub } },
    props: {
      creating: false,
      dirty: false,
      draftFolderId: null,
      draftTitle: '',
      saving: false,
      titleEditToken: 0,
      ...props,
    },
  })
  await flushPromises()
  return { wrapper, store }
}

afterEach(() => {
  useSnackbarState().dismiss()
  document.body.innerHTML = ''
})

describe('NotesBrowser', () => {
  it('根目录入口清除文件夹筛选，筛选空态与重命名令牌在非新建态下正确处理', async () => {
    const { wrapper, store } = await mountBrowser()
    store.filters.folder = 2
    await flushPromises()
    expect(wrapper.get('[data-test="folder-all"]').classes()).not.toContain(
      'notes-tree-all-selected',
    )
    await wrapper.get('[data-test="folder-all"]').trigger('click')
    expect(store.filters.folder).toBeNull()

    store.filters.search = '不存在'
    await flushPromises()
    expect(wrapper.find('.notes-tree-filter-empty').exists()).toBe(true)

    await wrapper.setProps({ titleEditToken: 1 })
    await flushPromises()
    expect(wrapper.findComponent(NotesTreeLevel).props('noteDraftEditing')).toBe(false)
    wrapper.unmount()

    const empty = await mountBrowser({}, { notes: [] })
    expect(empty.wrapper.find('.notes-tree-filter-empty').exists()).toBe(false)
    empty.wrapper.unmount()
  })

  it('移动到… 结合同级顺序，移动返回空结果或未包含目标时安全返回', async () => {
    const { wrapper, store } = await mountBrowser()
    const tree = wrapper.findComponent(NotesTreeLevel)
    const moved = { ...at(copyMarkdownNoteFixtures(), 0), folder_id: null }
    mocks.move.mockResolvedValueOnce([moved])
    tree.vm.$emit('move-note-to', { id: moved.id, parentId: null })
    await flushPromises()
    expect(mocks.move).toHaveBeenCalledWith(moved.id, {
      folder_id: null,
      ordered_ids: [3, moved.id],
    })
    expect(wrapper.emitted('note-moved')).toEqual([[moved]])

    const moveNoteSpy = vi.spyOn(store, 'moveNote').mockResolvedValueOnce(undefined)
    wrapper
      .findComponent(NotesTreeLevel)
      .vm.$emit('move', { type: 'note', id: moved.id, parentId: 1, orderedIds: [moved.id] })
    await flushPromises()
    expect(moveNoteSpy).toHaveBeenCalledOnce()
    moveNoteSpy.mockRestore()
    expect(wrapper.emitted('note-moved')).toHaveLength(1)

    mocks.move.mockResolvedValueOnce([])
    wrapper
      .findComponent(NotesTreeLevel)
      .vm.$emit('move', { type: 'note', id: moved.id, parentId: 1, orderedIds: [moved.id] })
    await flushPromises()
    expect(wrapper.emitted('note-moved')).toHaveLength(1)

    const moveFolderSpy = vi.spyOn(store, 'moveFolder').mockResolvedValueOnce(undefined)
    wrapper
      .findComponent(NotesTreeLevel)
      .vm.$emit('move', { type: 'folder', id: 2, parentId: null, orderedIds: [2] })
    await flushPromises()
    expect(moveFolderSpy).toHaveBeenCalledOnce()
    moveFolderSpy.mockRestore()
    wrapper.unmount()
  })

  it('复制副本返回空结果不提示，失败时回滚提示', async () => {
    const { wrapper, store } = await mountBrowser()
    const tree = wrapper.findComponent(NotesTreeLevel)
    const note = at(copyMarkdownNoteFixtures(), 0)
    const createSpy = vi.spyOn(store, 'create').mockResolvedValueOnce(undefined)
    tree.vm.$emit('duplicate-note', note)
    await flushPromises()
    expect(createSpy).toHaveBeenCalledOnce()
    expect(useSnackbarState().state.visible).toBe(false)

    createSpy.mockRejectedValueOnce(new Error('复制失败'))
    tree.vm.$emit('duplicate-note', note)
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('复制失败')
    createSpy.mockRestore()
    wrapper.unmount()
  })

  it('新建草稿取消与重新编辑切换编辑器显隐', async () => {
    const { wrapper } = await mountBrowser({ creating: true, draftTitle: '草稿标题' })
    const tree = wrapper.findComponent(NotesTreeLevel)
    expect(tree.props('noteDraftEditing')).toBe(true)

    tree.vm.$emit('note-draft-cancel')
    await flushPromises()
    expect(tree.props('noteDraftEditing')).toBe(false)

    tree.vm.$emit('note-draft-edit')
    await flushPromises()
    expect(tree.props('noteDraftEditing')).toBe(true)
    wrapper.unmount()
  })

  it('折叠正在新建子文件夹的父级时收起草稿行', async () => {
    const { wrapper, store } = await mountBrowser()
    store.filters.folder = 2
    await wrapper.get('[data-test="folder-create"]').trigger('click')
    await flushPromises()
    const tree = wrapper.findComponent(NotesTreeLevel)
    expect(tree.props('folderDraftOpen')).toBe(true)
    expect(tree.props('folderDraftParentId')).toBe(2)

    tree.vm.$emit('toggle-folder', 2)
    await flushPromises()
    expect(tree.props('folderDraftOpen')).toBe(false)
    expect(tree.props('folderDraftParentId')).toBeNull()
    wrapper.unmount()
  })

  it('子文件夹草稿保存中忽略重复提交与取消，完成后收起草稿', async () => {
    const { wrapper, store } = await mountBrowser()
    store.filters.folder = 2
    await wrapper.get('[data-test="folder-create"]').trigger('click')
    await flushPromises()
    const tree = wrapper.findComponent(NotesTreeLevel)
    let resolveCreate: ((folder: Folder) => void) | undefined
    const createFolderSpy = vi.spyOn(store, 'createFolder').mockReturnValueOnce(
      new Promise<Folder>((resolve) => {
        resolveCreate = resolve
      }),
    )

    tree.vm.$emit('folder-draft-commit', 2, '子目录')
    await flushPromises()
    expect(tree.props('folderDraftSaving')).toBe(true)
    tree.vm.$emit('folder-draft-commit', 2, '重复提交')
    tree.vm.$emit('folder-draft-cancel')
    await flushPromises()
    expect(createFolderSpy).toHaveBeenCalledTimes(1)
    expect(tree.props('folderDraftOpen')).toBe(true)

    resolveCreate?.({ ...at(folderFixtures, 1), id: 99, name: '子目录' })
    await flushPromises()
    expect(tree.props('folderDraftOpen')).toBe(false)
    expect(tree.props('folderDraftParentId')).toBeNull()
    createFolderSpy.mockRestore()
    wrapper.unmount()
  })

  it('子文件夹草稿返回空结果或抛错时保留草稿并推进聚焦令牌', async () => {
    const { wrapper, store } = await mountBrowser()
    store.filters.folder = 2
    await wrapper.get('[data-test="folder-create"]').trigger('click')
    await flushPromises()
    const tree = wrapper.findComponent(NotesTreeLevel)
    const createFolderSpy = vi.spyOn(store, 'createFolder').mockResolvedValueOnce(undefined)

    tree.vm.$emit('folder-draft-commit', 2, '失败目录')
    await flushPromises()
    expect(tree.props('folderDraftOpen')).toBe(true)
    expect(tree.props('folderDraftFocusToken')).toBe(0)

    createFolderSpy.mockRejectedValueOnce(new Error('目录失败'))
    tree.vm.$emit('folder-draft-commit', 2, '再次失败')
    await flushPromises()
    expect(tree.props('folderDraftFocusToken')).toBe(1)
    expect(useSnackbarState().state.message).toContain('目录失败')
    createFolderSpy.mockRestore()
    wrapper.unmount()
  })

  it('树面板头部常驻样式入口，按全局绑定切换状态并转发样式设置事件', async () => {
    const { wrapper } = await mountBrowser()
    const stylesStore = useStylesStore()
    const idleEntry = wrapper.get('[data-test="browser-styles-entry"]')
    expect(idleEntry.classes()).toContain('notes-browser-styles-entry')
    expect(idleEntry.attributes('data-global-bound')).toBe('false')
    expect(idleEntry.attributes('aria-label')).toBe('打开样式设计页')
    expect(idleEntry.classes()).toContain('text-on-surface-variant')
    expect(idleEntry.find('.mdi-palette-outline').exists()).toBe(true)
    await idleEntry.trigger('click')
    expect(wrapper.emitted('open-styles')).toHaveLength(1)

    stylesStore.styles = [
      {
        id: 1,
        name: '全局样式',
        css: '',
        is_global: true,
        updated_at: '2026-12-03T08:00:00Z',
      },
    ]
    await flushPromises()
    const activeEntry = wrapper.get('[data-test="browser-styles-entry"]')
    expect(activeEntry.attributes('data-global-bound')).toBe('true')
    expect(activeEntry.attributes('aria-label')).toBe('打开样式设计页 · 已全局绑定 1 份')
    expect(activeEntry.classes()).toContain('text-primary')
    expect(activeEntry.find('.mdi-palette').exists()).toBe(true)
    expect(wrapper.get('[data-test="browser-view-mine"]').attributes('aria-current')).toBe('page')

    await wrapper.get('[data-test="browser-view-mine"]').trigger('click')
    expect(wrapper.emitted('open-shared')).toBeUndefined()
    await wrapper.get('[data-test="browser-view-shared"]').trigger('click')
    expect(wrapper.emitted('open-shared')).toHaveLength(1)

    const tree = wrapper.findComponent(NotesTreeLevel)
    const folder = at(folderFixtures, 0)
    const note = at(copyMarkdownNoteFixtures(), 0)
    tree.vm.$emit('style-folder', folder)
    tree.vm.$emit('style-note', note)
    await flushPromises()
    expect(wrapper.emitted('style-folder')).toEqual([[folder]])
    expect(wrapper.emitted('style-note')).toEqual([[note]])
    wrapper.unmount()
  })

  it('转发新建、拖拽状态与重命名保存事件', async () => {
    const { wrapper } = await mountBrowser()
    const tree = wrapper.findComponent(NotesTreeLevel)
    const note = at(copyMarkdownNoteFixtures(), 0)
    tree.vm.$emit('create-note', 2)
    tree.vm.$emit('drag-start')
    tree.vm.$emit('note-renamed', note)
    await flushPromises()

    expect(wrapper.emitted('create-note')).toEqual([[2]])
    expect(wrapper.emitted('note-renamed')).toEqual([[note]])
    expect(wrapper.classes()).toContain('notes-browser-dragging')
    tree.vm.$emit('drag-end')
    await flushPromises()
    expect(wrapper.classes()).not.toContain('notes-browser-dragging')
    wrapper.unmount()
  })
})
