import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Folder } from '@/api/folders'
import NotesTreeFolderRow from '@/components/notes/NotesTreeFolderRow.vue'
import NotesTreeInlineTitle from '@/components/notes/NotesTreeInlineTitle.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useUiStore } from '@/stores/ui'

import { folderFixtures } from '../fixtures/entities'
import { at } from '../utils/data'

const mocks = vi.hoisted(() => ({
  listFolders: vi.fn(),
  updateFolder: vi.fn(),
  moveFolder: vi.fn(),
}))

vi.mock('@/api/folders', () => ({
  list: mocks.listFolders,
  create: vi.fn(),
  update: mocks.updateFolder,
  move: mocks.moveFolder,
  remove: vi.fn(),
}))

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NotesTreeFolderRow')
  void allure.layer('unit')
  void allure.severity('normal')
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listFolders.mockResolvedValue(folderFixtures.map((folder) => ({ ...folder })))
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

interface MountedRow {
  wrapper: ReturnType<typeof mount<typeof NotesTreeFolderRow>>
  folder: Folder
}

async function mountRow(folderId = 1, collapsed = false): Promise<MountedRow> {
  setActivePinia(createPinia())
  const store = useNotesStore()
  await store.fetchFolders()
  const folder = at(store.folders, folderId === 1 ? 0 : 1)
  const wrapper = mount(NotesTreeFolderRow, {
    attachTo: document.body,
    props: { collapsed, folder, selected: false },
  })
  await flushPromises()
  return { wrapper, folder }
}

async function openMenu(wrapper: MountedRow['wrapper']): Promise<void> {
  wrapper.get('.notes-tree-row').element.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 24,
      clientY: 24,
    }),
  )
  await flushPromises()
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

describe('NotesTreeFolderRow', () => {
  it('页面级重命名请求与菜单内 F2 都能进入行内编辑，并忽略非本行或空请求', async () => {
    const { wrapper, folder } = await mountRow()
    const input = `[data-test="folder-name-${String(folder.id)}"]`
    const uiStore = useUiStore()

    uiStore.notesRenameRequest = null
    await flushPromises()
    uiStore.requestNotesRename('note', folder.id)
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(false)
    uiStore.requestNotesRename('folder', folder.id + 1)
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(false)

    uiStore.requestNotesRename('folder', folder.id)
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(true)
    await wrapper.get(`[data-test="folder-name-${String(folder.id)}-cancel"]`).trigger('click')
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

  it('右键菜单提供九项五组，并按项抛出对应事件', async () => {
    const { wrapper, folder } = await mountRow()
    await openMenu(wrapper)

    const id = String(folder.id)
    const items = [...document.querySelectorAll('[data-test^="folder-menu-"]')]
    expect(items.map((item) => item.getAttribute('data-test'))).toEqual([
      `folder-menu-toggle-${id}`,
      `folder-menu-rename-${id}`,
      `folder-menu-create-folder-${id}`,
      `folder-menu-create-note-${id}`,
      `folder-menu-move-${id}`,
      `folder-menu-style-${id}`,
      `folder-menu-share-${id}`,
      `folder-menu-export-${id}`,
      `folder-menu-delete-${id}`,
    ])
    expect(document.querySelectorAll('.notes-tree-menu .v-divider')).toHaveLength(4)
    expect(document.querySelector(`[data-test="folder-menu-delete-${id}"]`)?.className).toContain(
      'text-error',
    )

    await clickDocument(`folder-menu-toggle-${id}`)
    expect(wrapper.emitted('toggle')).toEqual([[folder.id]])

    await openMenu(wrapper)
    await clickDocument(`folder-menu-create-folder-${id}`)
    expect(wrapper.emitted('create-folder')).toEqual([[folder.id]])

    await openMenu(wrapper)
    await clickDocument(`folder-menu-create-note-${id}`)
    expect(wrapper.emitted('create-note')).toEqual([[folder.id]])

    await openMenu(wrapper)
    await clickDocument(`folder-menu-style-${id}`)
    expect(wrapper.emitted('style-folder')).toEqual([[folder]])

    await openMenu(wrapper)
    await clickDocument(`folder-menu-export-${id}`)
    expect(wrapper.emitted('export-folder')).toEqual([[folder]])

    await openMenu(wrapper)
    await clickDocument(`folder-menu-delete-${id}`)
    expect(wrapper.emitted('delete-folder')).toEqual([[folder]])
    wrapper.unmount()
  })

  it('行内「新建笔记」按钮向当前文件夹抛出 create-note', async () => {
    const { wrapper, folder } = await mountRow()
    await wrapper.get(`[data-test="folder-create-note-${String(folder.id)}"]`).trigger('click')
    expect(wrapper.emitted('create-note')).toEqual([[folder.id]])
    wrapper.unmount()
  })

  it('双击、F2 与右键重命名进入行内编辑，Esc 取消还原', async () => {
    const { wrapper, folder } = await mountRow()
    const selectButton = wrapper.get(`[data-test="folder-select-${String(folder.id)}"]`)
    expect(selectButton.attributes('aria-keyshortcuts')).toBe('Space F2')
    const space = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: ' ',
    })
    selectButton.element.dispatchEvent(space)
    await flushPromises()
    expect(space.defaultPrevented).toBe(false)
    const input = `[data-test="folder-name-${String(folder.id)}"]`

    await wrapper.get(`[data-test="folder-select-${String(folder.id)}"]`).trigger('dblclick')
    expect(wrapper.find(input).exists()).toBe(true)
    await wrapper.get(input).trigger('keydown.esc')
    expect(wrapper.find(input).exists()).toBe(false)
    expect(wrapper.get(`[data-test="folder-select-${String(folder.id)}"]`).text()).toBe(folder.name)

    await wrapper.get(`[data-test="folder-select-${String(folder.id)}"]`).trigger('keydown.f2')
    expect(wrapper.find(input).exists()).toBe(true)
    wrapper.unmount()
  })

  it('提交名称走 folders.update，空名称不提交，失败保留输入', async () => {
    const { wrapper, folder } = await mountRow()
    const input = `[data-test="folder-name-${String(folder.id)}"]`

    await wrapper.get(`[data-test="folder-select-${String(folder.id)}"]`).trigger('dblclick')
    await wrapper.get(input).setValue('   ')
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(mocks.updateFolder).not.toHaveBeenCalled()
    expect(wrapper.find(`[data-test="folder-name-${String(folder.id)}-error"]`).exists()).toBe(true)

    mocks.updateFolder.mockResolvedValueOnce({ ...folder, name: '新名称' })
    await wrapper.get(input).setValue('  新名称  ')
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(mocks.updateFolder).toHaveBeenCalledWith(folder.id, { name: '新名称' })
    expect(wrapper.find(input).exists()).toBe(false)
    expect(useSnackbarState().state.message).toBe('文件夹修改已保存。')

    await wrapper.get(`[data-test="folder-select-${String(folder.id)}"]`).trigger('dblclick')
    await wrapper.get(input).setValue('失败名称')
    mocks.updateFolder.mockRejectedValueOnce(new Error('保存失败'))
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('保存失败')
    expect((wrapper.get(input).element as HTMLInputElement).value).toBe('失败名称')
    // 保存中 input 被禁用，失败后必须把焦点交还，方便直接重试。
    expect(document.activeElement).toBe(wrapper.get(input).element)
    wrapper.unmount()
  })

  it('文件夹公开开关回显图标与菜单状态，切换成功后更新 store', async () => {
    const { wrapper, folder } = await mountRow()
    const id = String(folder.id)
    expect(wrapper.find('.notes-tree-share-icon').exists()).toBe(false)
    await openMenu(wrapper)
    expect(document.querySelector(`[data-test="folder-menu-share-${id}"]`)?.textContent).toContain(
      '设为公开',
    )

    expect(wrapper.find('.notes-tree-style-icon').exists()).toBe(false)
    await wrapper.setProps({ folder: { ...folder, is_public: true, style_ids: [2] } })
    expect(wrapper.find('.notes-tree-share-icon').exists()).toBe(true)
    expect(wrapper.find('.notes-tree-style-icon').exists()).toBe(true)
    expect(wrapper.get('.notes-tree-style-icon').attributes('title')).toBe('已绑定样式')
    await openMenu(wrapper)
    expect(document.querySelector(`[data-test="folder-menu-share-${id}"]`)?.textContent).toContain(
      '设为仅自己',
    )
    mocks.updateFolder.mockResolvedValueOnce({ ...folder, is_public: false })
    await clickDocument(`folder-menu-share-${id}`)
    expect(mocks.updateFolder).toHaveBeenCalledWith(folder.id, { is_public: false })
    wrapper.unmount()
  })

  it('文件夹公开开关失败时提示回滚，并在请求期间禁用菜单项', async () => {
    const { wrapper, folder } = await mountRow()
    const id = String(folder.id)
    let rejectRequest: ((reason?: unknown) => void) | undefined
    mocks.updateFolder.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRequest = reject
      }),
    )
    await openMenu(wrapper)
    await clickDocument(`folder-menu-share-${id}`)
    expect(mocks.updateFolder).toHaveBeenCalledWith(folder.id, { is_public: true })
    await openMenu(wrapper)
    expect(menuItemDisabled(`folder-menu-share-${id}`)).toBe(true)
    rejectRequest?.(new Error('公开失败'))
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('公开失败')
    wrapper.unmount()
  })

  it('移动到… 子菜单禁用自身与后代，根目录按当前父级禁用', async () => {
    const root = await mountRow(1)
    await openMenu(root.wrapper)
    await clickDocument('folder-menu-move-1')
    expect(menuItemDisabled('folder-move-to-root')).toBe(true)
    expect(menuItemDisabled('folder-move-to-2')).toBe(true)
    root.wrapper.unmount()

    const child = await mountRow(2)
    await openMenu(child.wrapper)
    await clickDocument('folder-menu-move-2')
    await clickDocument('folder-move-to-root')
    expect(child.wrapper.emitted('move-folder-to')).toEqual([[{ id: 2, parentId: null }]])
    child.wrapper.unmount()
  })

  it('折叠态显示展开入口与折叠图标，菜单切换仍抛出 toggle', async () => {
    const { wrapper, folder } = await mountRow(1, true)
    const id = String(folder.id)
    expect(wrapper.get(`[data-test="folder-toggle-${id}"]`).attributes('aria-label')).toContain(
      '展开',
    )
    await openMenu(wrapper)
    expect(document.querySelector(`[data-test="folder-menu-toggle-${id}"]`)?.textContent).toContain(
      '展开',
    )
    await clickDocument(`folder-menu-toggle-${id}`)
    expect(wrapper.emitted('toggle')).toEqual([[folder.id]])

    await wrapper.get(`[data-test="folder-select-${id}"]`).trigger('dblclick')
    expect(wrapper.get('.notes-tree-inline-icon').classes()).toContain('mdi-folder-outline')
    wrapper.unmount()
  })

  it('编辑态下再次请求重命名被忽略，提交原名直接退出且不发请求', async () => {
    const { wrapper, folder } = await mountRow()
    const id = String(folder.id)
    const input = `[data-test="folder-name-${id}"]`
    await wrapper.get(`[data-test="folder-select-${id}"]`).trigger('dblclick')
    expect(wrapper.find(input).exists()).toBe(true)

    // 编辑态下再次收到页面级重命名请求会被忽略，不会重置已输入内容。
    useUiStore().requestNotesRename('folder', folder.id)
    await flushPromises()
    expect(wrapper.findAll(input)).toHaveLength(1)

    await wrapper.get(input).setValue(folder.name)
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(mocks.updateFolder).not.toHaveBeenCalled()
    expect(wrapper.find(input).exists()).toBe(false)
    wrapper.unmount()
  })

  it('同一文件夹已有变更在途时重命名返回空结果并保持编辑态', async () => {
    const { wrapper, folder } = await mountRow()
    const store = useNotesStore()
    const id = String(folder.id)
    const input = `[data-test="folder-name-${id}"]`
    let release: (() => void) | undefined
    mocks.updateFolder.mockReturnValueOnce(
      new Promise<Folder>((resolve) => {
        release = () => {
          resolve({ ...folder, name: '占位名称' })
        }
      }),
    )
    const pendingUpdate = store.updateFolder(folder.id, { name: '占位名称' })

    await wrapper.get(`[data-test="folder-select-${id}"]`).trigger('dblclick')
    await wrapper.get(input).setValue('新名称')
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(true)
    expect(mocks.updateFolder).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(wrapper.get(input).element)

    release?.()
    await pendingUpdate
    await flushPromises()
    wrapper.unmount()
  })

  it('保存中再次提交重命名被忽略', async () => {
    const { wrapper, folder } = await mountRow()
    const id = String(folder.id)
    const input = `[data-test="folder-name-${id}"]`
    let release: (() => void) | undefined
    mocks.updateFolder.mockReturnValueOnce(
      new Promise<Folder>((resolve) => {
        release = () => {
          resolve({ ...folder, name: '新名称' })
        }
      }),
    )
    await wrapper.get(`[data-test="folder-select-${id}"]`).trigger('dblclick')
    await wrapper.get(input).setValue('新名称')
    await wrapper.get(input).trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.get(input).attributes('disabled')).toBeDefined()

    wrapper.findComponent(NotesTreeInlineTitle).vm.$emit('commit', '再次提交')
    await flushPromises()
    expect(mocks.updateFolder).toHaveBeenCalledTimes(1)

    release?.()
    await flushPromises()
    expect(wrapper.find(input).exists()).toBe(false)
    wrapper.unmount()
  })
})
