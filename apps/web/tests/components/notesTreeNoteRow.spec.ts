import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Note } from '@/api/notes'
import NotesTreeInlineTitle from '@/components/notes/NotesTreeInlineTitle.vue'
import NotesTreeNoteRow from '@/components/notes/NotesTreeNoteRow.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useUiStore } from '@/stores/ui'

import { copyMarkdownNoteFixtures, folderFixtures, toNoteDetail } from '../fixtures/entities'
import { at, required } from '../utils/data'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  listFolders: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  list: mocks.list,
  get: mocks.get,
  create: mocks.create,
  update: mocks.update,
  move: mocks.move,
  remove: mocks.remove,
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  copyShared: vi.fn(),
}))
vi.mock('@/api/folders', () => ({
  list: mocks.listFolders,
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}))

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NotesTreeNoteRow')
  void allure.layer('unit')
  void allure.severity('normal')
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.list.mockResolvedValue(copyMarkdownNoteFixtures())
  mocks.listFolders.mockResolvedValue(folderFixtures.map((folder) => ({ ...folder })))
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

interface MountedRow {
  wrapper: ReturnType<typeof mount<typeof NotesTreeNoteRow>>
  note: Note
}

async function mountRow(
  props: Partial<{ active: boolean; dirty: boolean; saving: boolean }> = {},
): Promise<MountedRow> {
  setActivePinia(createPinia())
  const store = useNotesStore()
  await store.fetchNotes()
  await store.fetchFolders()
  const note = at(store.ordered, 0)
  const wrapper = mount(NotesTreeNoteRow, {
    attachTo: document.body,
    props: { active: false, dirty: false, note, saving: false, ...props },
  })
  await flushPromises()
  return { wrapper, note }
}

async function openMenu(wrapper: MountedRow['wrapper']): Promise<void> {
  openContextMenu(wrapper.get('.notes-tree-row').element)
  await flushPromises()
}

/** 用带坐标与按键信息的原生事件触发右键菜单，贴近真实浏览器行为。 */
function openContextMenu(element: Element): void {
  element.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 24,
      clientY: 24,
    }),
  )
}

async function clickDocument(testId: string): Promise<void> {
  const element = document.querySelector(`[data-test="${testId}"]`)
  if (!(element instanceof HTMLElement)) {
    throw new Error(`找不到菜单项：${testId}`)
  }
  element.click()
  await flushPromises()
}

/** 菜单项的禁用状态在 v-list-item 根节点上，data-test 可能落在内层内容节点。 */
function menuItemDisabled(testId: string): boolean {
  return (
    document
      .querySelector(`[data-test="${testId}"]`)
      ?.closest('.v-list-item')
      ?.classList.contains('v-list-item--disabled') ?? false
  )
}

describe('NotesTreeNoteRow', () => {
  it('单击选中、双击与 F2 进入行内编辑，保存指示只在激活时出现', async () => {
    const { wrapper, note } = await mountRow({ active: true, dirty: true })
    const selectButton = wrapper.get(`[data-test="note-select-${String(note.id)}"]`)
    expect(selectButton.text()).toBe(note.title)
    expect(selectButton.attributes('aria-keyshortcuts')).toBe('Enter F2')
    expect(wrapper.get('[data-test="note-saved-indicator"]').attributes('title')).toBe(
      '有未保存修改',
    )
    expect(wrapper.find(`[data-test="note-drag-${String(note.id)}"]`).exists()).toBe(true)

    await selectButton.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[note.id]])

    const enter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
    })
    selectButton.element.dispatchEvent(enter)
    await flushPromises()
    expect(enter.defaultPrevented).toBe(false)

    await wrapper.get(`[data-test="note-select-${String(note.id)}"]`).trigger('dblclick')
    expect(wrapper.find(`[data-test="note-title-${String(note.id)}"]`).exists()).toBe(true)
    await wrapper.get(`[data-test="note-title-${String(note.id)}-cancel"]`).trigger('click')
    expect(wrapper.find(`[data-test="note-select-${String(note.id)}"]`).exists()).toBe(true)

    await wrapper.get(`[data-test="note-select-${String(note.id)}"]`).trigger('keydown.f2')
    expect(wrapper.find(`[data-test="note-title-${String(note.id)}"]`).exists()).toBe(true)
    wrapper.unmount()
  })

  it('页面级重命名请求与菜单内 F2 都能进入行内编辑，并忽略非本行或空请求', async () => {
    const { wrapper, note } = await mountRow()
    const input = `[data-test="note-title-${String(note.id)}"]`
    const uiStore = useUiStore()

    uiStore.notesRenameRequest = null
    await flushPromises()
    uiStore.requestNotesRename('folder', note.id)
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(false)
    uiStore.requestNotesRename('note', note.id + 1)
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(false)

    uiStore.requestNotesRename('note', note.id)
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(true)
    await wrapper.get(`[data-test="note-title-${String(note.id)}-cancel"]`).trigger('click')
    expect(wrapper.find(input).exists()).toBe(false)

    await openMenu(wrapper)
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }),
    )
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }),
    )
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(true)
    wrapper.unmount()
  })

  it('公开与样式绑定图标可同时显示，状态写入可访问名称', async () => {
    const { wrapper, note } = await mountRow()
    expect(wrapper.find('.notes-tree-share-icon').exists()).toBe(false)
    expect(wrapper.find('.notes-tree-style-icon').exists()).toBe(false)

    await wrapper.setProps({ note: { ...note, is_public: true, style_ids: [1] } })

    const selectButton = wrapper.get(`[data-test="note-select-${String(note.id)}"]`)
    expect(wrapper.find('.notes-tree-share-icon').exists()).toBe(true)
    expect(wrapper.find('.notes-tree-style-icon').exists()).toBe(true)
    expect(wrapper.get('.notes-tree-share-icon').attributes('title')).toBe(
      `笔记“${note.title}”已公开`,
    )
    expect(wrapper.get('.notes-tree-style-icon').attributes('title')).toBe('已绑定样式')
    expect(selectButton.text()).toContain('已公开')
    expect(selectButton.text()).toContain('已绑定样式')
    wrapper.unmount()
  })

  it('右键菜单提供七项四组，并按项抛出对应事件', async () => {
    const { wrapper, note } = await mountRow()
    await openMenu(wrapper)

    const id = String(note.id)
    const items = [...document.querySelectorAll('[data-test^="note-menu-"]')]
    expect(items.map((item) => item.getAttribute('data-test'))).toEqual([
      `note-menu-open-${id}`,
      `note-menu-rename-${id}`,
      `note-menu-backlinks-${id}`,
      `note-menu-graph-${id}`,
      `note-menu-move-${id}`,
      `note-menu-duplicate-${id}`,
      `note-menu-style-${id}`,
      `note-menu-export-${id}`,
      `note-menu-delete-${id}`,
    ])
    expect(document.querySelectorAll('.notes-tree-menu .v-divider')).toHaveLength(3)
    expect(document.querySelector('[data-test="note-menu-open-1"]')?.getAttribute('role')).toBe(
      'menuitem',
    )

    await clickDocument(`note-menu-open-${id}`)
    expect(wrapper.emitted('select')).toEqual([[note.id]])

    await openMenu(wrapper)
    await clickDocument(`note-menu-backlinks-${id}`)
    expect(wrapper.emitted('backlinks-note')).toEqual([[note]])

    await openMenu(wrapper)
    await clickDocument(`note-menu-graph-${id}`)
    expect(wrapper.emitted('graph-note')).toEqual([[note]])

    await openMenu(wrapper)
    await clickDocument(`note-menu-duplicate-${id}`)
    expect(wrapper.emitted('duplicate-note')).toEqual([[note]])

    await openMenu(wrapper)
    await clickDocument(`note-menu-style-${id}`)
    expect(wrapper.emitted('style-note')).toEqual([[note]])

    await openMenu(wrapper)
    await clickDocument(`note-menu-export-${id}`)
    expect(wrapper.emitted('export-note')).toEqual([[note]])

    await openMenu(wrapper)
    await clickDocument(`note-menu-delete-${id}`)
    expect(wrapper.emitted('delete-note')).toEqual([[note]])
    wrapper.unmount()
  })

  it('⋯ 别名按钮打开同一菜单，移动到… 子菜单给出根目录与文件夹树', async () => {
    const { wrapper, note } = await mountRow()
    await wrapper.get(`[data-test="note-actions-${String(note.id)}"]`).trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="note-menu-rename-1"]')).not.toBeNull()

    await clickDocument('note-menu-move-1')
    const root = required(document.querySelector('[data-test="note-move-to-root"]'), '根目录项')
    expect(root.textContent).toBeDefined()
    const target = required(document.querySelector('[data-test="note-move-to-1"]'), '文件夹 1')
    expect(target.textContent).toContain('工作')
    await clickDocument('note-move-to-1')
    expect(wrapper.emitted('move-note-to')).toEqual([[{ id: note.id, parentId: 1 }]])
    wrapper.unmount()
  })

  it('重命名只 PATCH 标题，成功后回到普通态并抛出保存事件', async () => {
    const { wrapper, note } = await mountRow()
    const renamed = { ...toNoteDetail(note), title: '新标题' }
    mocks.update.mockResolvedValueOnce(renamed)

    await openMenu(wrapper)
    await clickDocument(`note-menu-rename-${String(note.id)}`)
    await wrapper.get(`[data-test="note-title-${String(note.id)}"]`).setValue('  新标题  ')
    await wrapper.get(`[data-test="note-title-${String(note.id)}"]`).trigger('keydown.enter')
    await flushPromises()

    expect(mocks.update).toHaveBeenCalledWith(note.id, { title: '新标题' })
    expect(wrapper.emitted('rename-saved')).toEqual([[renamed]])
    expect(wrapper.find(`[data-test="note-title-${String(note.id)}"]`).exists()).toBe(false)
    expect(useSnackbarState().state.message).toBe('笔记修改已保存。')
    wrapper.unmount()
  })

  it('标题未变化不提交请求，接口失败保留编辑态与已输入内容', async () => {
    const { wrapper, note } = await mountRow()
    const input = `[data-test="note-title-${String(note.id)}"]`

    await wrapper.get(`[data-test="note-select-${String(note.id)}"]`).trigger('dblclick')
    await wrapper.get(input).setValue(note.title)
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(wrapper.find(input).exists()).toBe(false)

    await wrapper.get(`[data-test="note-select-${String(note.id)}"]`).trigger('dblclick')
    await wrapper.get(input).setValue('失败标题')
    mocks.update.mockRejectedValueOnce(new Error('保存失败'))
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()

    expect(useSnackbarState().state.message).toContain('保存失败')
    const editor = wrapper.get(input)
    expect((editor.element as HTMLInputElement).value).toBe('失败标题')
    // 保存中 input 被禁用，失败后必须把焦点交还，方便直接重试。
    expect(document.activeElement).toBe(editor.element)
    expect(wrapper.emitted('rename-saved')).toBeUndefined()
    wrapper.unmount()
  })

  it('保存中禁用删除项，接口返回空结果时保持编辑态', async () => {
    const { wrapper, note } = await mountRow({ saving: true })
    await openMenu(wrapper)
    expect(menuItemDisabled('note-menu-delete-1')).toBe(true)
    await clickDocument('note-menu-delete-1')
    expect(wrapper.emitted('delete-note')).toEqual([[note]])

    await wrapper.setProps({ saving: false })
    const store = useNotesStore()
    const input = `[data-test="note-title-${String(note.id)}"]`
    let release: (() => void) | undefined
    mocks.update.mockReturnValueOnce(
      new Promise<Note>((resolve) => {
        release = () => {
          resolve({ ...toNoteDetail(note), title: '占位标题' })
        }
      }),
    )
    const pendingUpdate = store.update(note.id, { title: '占位标题' })
    await wrapper.get(`[data-test="note-select-${String(note.id)}"]`).trigger('dblclick')
    await wrapper.get(input).setValue('无结果标题')
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get(input).element)
    expect(mocks.update).toHaveBeenCalledTimes(1)

    release?.()
    await pendingUpdate
    await flushPromises()
    wrapper.unmount()
  })

  it('编辑态下再次触发重命名被忽略，保存中重复提交也只请求一次', async () => {
    const { wrapper, note } = await mountRow()
    const id = String(note.id)
    const input = `[data-test="note-title-${id}"]`
    await wrapper.get(`[data-test="note-select-${id}"]`).trigger('dblclick')
    expect(wrapper.find(input).exists()).toBe(true)

    // 编辑态下再次收到页面级重命名请求会被忽略，不会重置已输入内容。
    useUiStore().requestNotesRename('note', note.id)
    await flushPromises()
    expect(wrapper.findAll(input)).toHaveLength(1)

    let release: (() => void) | undefined
    mocks.update.mockReturnValueOnce(
      new Promise<Note>((resolve) => {
        release = () => {
          resolve({ ...toNoteDetail(note), title: '新标题' })
        }
      }),
    )
    await wrapper.get(input).setValue('新标题')
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    wrapper.findComponent(NotesTreeInlineTitle).vm.$emit('commit', '再次提交')
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledTimes(1)

    release?.()
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(false)
    wrapper.unmount()
  })
})
