import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { VDialog, VSwitch, VTextField } from 'vuetify/components'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note, NoteDetail, NoteQuery } from '@/api/notes'
import InsertNoteLinkDialog from '@/components/notes/InsertNoteLinkDialog.vue'
import NoteConflictDialog from '@/components/notes/NoteConflictDialog.vue'
import NoteLeaveDialog from '@/components/notes/NoteLeaveDialog.vue'
import NotePreview from '@/components/notes/NotePreview.vue'
import NotesBrowser from '@/components/notes/NotesBrowser.vue'
import NoteShareToggle from '@/components/notes/NoteShareToggle.vue'
import NoteSourceEditor from '@/components/notes/NoteSourceEditor.vue'
import StylePickerDialog from '@/components/notes/StylePickerDialog.vue'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import NotesTreeLevel from '@/components/notes/NotesTreeLevel.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { useUiStore } from '@/stores/ui'
import NotesView from '@/views/NotesView.vue'

import { copyMarkdownNoteFixtures, folderFixtures, toNoteDetail } from '../fixtures/entities'
import {
  NoteSourceEditorStub,
  noteSourceEditorApplyEdit,
  noteSourceEditorFocus,
  noteSourceEditorGetSelection,
  noteSourceEditorRunCommand,
  noteSourceEditorScrollToLine,
} from '../fixtures/noteEditorStub'
import { NotePreviewStub } from '../fixtures/notePreviewStub'
import { at, required } from '../utils/data'
beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/NotesView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false, xs: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({ smAndDown: display.smAndDown, xs: display.xs }),
  }
})

const mocks = vi.hoisted(() => ({
  listPage: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateKeepalive: vi.fn(),
  moveNote: vi.fn(),
  remove: vi.fn(),
  listFolders: vi.fn(),
  createFolder: vi.fn(),
  updateFolder: vi.fn(),
  moveFolder: vi.fn(),
  removeFolder: vi.fn(),
  listStyles: vi.fn(),
  createStyle: vi.fn(),
  updateStyle: vi.fn(),
  deleteStyle: vi.fn(),
  setStyleGlobal: vi.fn(),
  getSharedIndex: vi.fn(),
  getSharedFolders: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  list: mocks.listPage,
  get: mocks.get,
  create: mocks.create,
  update: mocks.update,
  updateKeepalive: mocks.updateKeepalive,
  move: mocks.moveNote,
  remove: mocks.remove,
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
  getShared: vi.fn(),
  getSharedIndex: mocks.getSharedIndex,
  getSharedFolders: mocks.getSharedFolders,
  copyShared: vi.fn(),
}))
vi.mock('@/api/folders', () => ({
  list: mocks.listFolders,
  create: mocks.createFolder,
  update: mocks.updateFolder,
  move: mocks.moveFolder,
  remove: mocks.removeFolder,
}))
vi.mock('@/api/styles', () => ({
  listStyles: mocks.listStyles,
  createStyle: mocks.createStyle,
  updateStyle: mocks.updateStyle,
  deleteStyle: mocks.deleteStyle,
  setStyleGlobal: mocks.setStyleGlobal,
}))

const exportMocks = vi.hoisted(() => ({
  exportNoteMarkdown: vi.fn(),
  exportFolderZip: vi.fn(),
}))
vi.mock('@/utils/notesExport', () => exportMocks)

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function apiError(message: string): ApiError {
  return new ApiError('network', 'apiErrors.network', message, null)
}

function notePage(results: Note[]): Note[] {
  return results
}

function foldersCopy(): Folder[] {
  return folderFixtures.map((folder) => ({ ...folder }))
}

function styleFixtures(): {
  id: number
  name: string
  css: string
  is_global: boolean
  updated_at: string
}[] {
  return [
    {
      id: 11,
      name: '论文排版',
      css: '.paper{font-size:14px}',
      is_global: false,
      updated_at: '2026-12-03T08:00:00Z',
    },
    {
      id: 12,
      name: '便签底色',
      css: '.card{background:#fff}',
      is_global: false,
      updated_at: '2026-12-02T08:00:00Z',
    },
  ]
}

interface MountedView {
  wrapper: VueWrapper
  store: ReturnType<typeof useNotesStore>
  router: Router
}

async function makeRouter(initialPath = '/notes'): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: { template: '<div />' } },
      { path: '/notes/graph', component: { template: '<div />' } },
      { path: '/notes/styles', name: 'notes-styles', component: { template: '<div />' } },
      { path: '/notes/shared', name: 'notes-shared', component: { template: '<div />' } },
      {
        path: '/notes/shared/:id',
        name: 'notes-shared-detail',
        component: { template: '<div />' },
      },
    ],
  })
  await router.push(initialPath)
  await router.isReady()
  return router
}

interface MountOptions {
  /** 默认先展开全部文件夹，让既有用例能直接点到子层级行；折叠行为用例显式传 false。 */
  expandFolders?: boolean
}

async function mountView(initialPath?: string, options: MountOptions = {}): Promise<MountedView> {
  const pinia: Pinia = createPinia()
  setActivePinia(pinia)
  const store = useNotesStore()
  const router = await makeRouter(initialPath)
  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router],
      stubs: { NoteSourceEditor: NoteSourceEditorStub, NotePreview: NotePreviewStub },
    },
  })
  await flushPromises()
  if (options.expandFolders !== false) {
    await expandAllFolders()
  }
  return { wrapper, store, router }
}

async function mountRoutedView(
  initialPath = '/notes',
): Promise<MountedView & { view: VueWrapper }> {
  const pinia: Pinia = createPinia()
  setActivePinia(pinia)
  const store = useNotesStore()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: NotesView },
      { path: '/other', component: { template: '<div data-test="other-route" />' } },
    ],
  })
  await router.push(initialPath)
  await router.isReady()
  const wrapper = mount(
    { template: '<router-view />' },
    {
      attachTo: document.body,
      global: {
        plugins: [pinia, router],
        stubs: { NoteSourceEditor: NoteSourceEditorStub, NotePreview: NotePreviewStub },
      },
    },
  )
  await flushPromises()
  await expandAllFolders()
  return { wrapper, store, router, view: wrapper.findComponent(NotesView) }
}

function seedLocalDraft(
  key: string,
  overrides: Partial<{
    noteId: number | null
    title: string
    content_md: string
    folder_id: number | null
    baseVersion: number | null
    updatedAt: number
  }> = {},
): void {
  const draft = {
    noteId: 1,
    title: '项目决策记录',
    content_md: '本地未同步正文',
    folder_id: 2,
    baseVersion: 0,
    updatedAt: 100,
    ...overrides,
  }
  localStorage.setItem(`daily-suite.note-draft:${key}`, JSON.stringify(draft))
}

function localDraftRaw(key: string): string | null {
  return localStorage.getItem(`daily-suite.note-draft:${key}`)
}

/** 默认折叠是产品行为，需要访问子层级行的既有用例先递归点开全部文件夹。 */
async function expandAllFolders(): Promise<void> {
  for (;;) {
    // 移动端浏览面板会 teleport 到 body，统一从 document 查询避免漏节点。
    const collapsedToggles = Array.from(
      document.querySelectorAll<HTMLElement>('[data-test^="folder-toggle-"]'),
    ).filter((toggle) => toggle.getAttribute('aria-expanded') === 'false')
    if (collapsedToggles.length === 0) {
      return
    }
    for (const toggle of collapsedToggles) {
      toggle.click()
    }
    await flushPromises()
  }
}

function field(wrapper: VueWrapper, testId: string): VueWrapper<VTextField> {
  const component = wrapper
    .findAllComponents(VTextField)
    .find((item) => item.attributes('data-test') === testId)
  if (component === undefined) {
    throw new Error(`找不到输入框：${testId}`)
  }
  return component
}

async function fillField(wrapper: VueWrapper, testId: string, value: string): Promise<void> {
  await field(wrapper, testId).find('input').setValue(value)
}

/** 当前正文区的保存状态文案，作为「已打开笔记」的稳定探针。 */
function saveStatus(wrapper: VueWrapper): string {
  return wrapper.get('[data-test="note-save-status"]').text()
}

/** 在侧栏草稿行填写并提交标题：Enter 等价于侧栏内联编辑的确认。 */
async function commitDraftTitle(wrapper: VueWrapper, value: string): Promise<void> {
  const input = wrapper.get('[data-test="note-draft-title"]')
  await input.setValue(value)
  await input.trigger('keydown.enter')
  await flushPromises()
}

/** 用带坐标与按键信息的原生事件打开侧栏行右键菜单。 */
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

/** 打开侧栏笔记行的右键菜单。 */
async function openNoteMenu(wrapper: VueWrapper, id: number): Promise<void> {
  openContextMenu(wrapper.get(`[data-test="note-select-${String(id)}"]`).element)
  await flushPromises()
}

/** 打开侧栏文件夹行的右键菜单。 */
async function openFolderMenu(wrapper: VueWrapper, id: number): Promise<void> {
  openContextMenu(wrapper.get(`[data-test="folder-select-${String(id)}"]`).element)
  await flushPromises()
}

/** 修改正文制造未保存状态；标题已移到侧栏，正文是唯一的草稿来源。 */
async function dirtyEditor(wrapper: VueWrapper, content = '尚未保存的正文'): Promise<void> {
  wrapper.findComponent(NoteSourceEditor).vm.$emit('update:content', content)
  await flushPromises()
}

async function clickDocument(testId: string): Promise<void> {
  const element = document.querySelector(`[data-test="${testId}"]`)
  if (!(element instanceof HTMLElement)) {
    throw new Error(`找不到对话框按钮：${testId}`)
  }
  element.click()
  await flushPromises()
}

/** 点击侧栏文件夹行的 ⋯ 别名按钮，再点菜单项。 */
async function clickFolderAction(
  wrapper: VueWrapper,
  action: 'folder-delete' | 'folder-style',
  id: number,
): Promise<void> {
  await wrapper.get(`[data-test="folder-actions-${String(id)}"]`).trigger('click')
  await flushPromises()
  await clickDocument(`folder-menu-${action.replace('folder-', '')}-${String(id)}`)
}

beforeEach(() => {
  display.smAndDown = false
  display.xs = false
  localStorage.clear()
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.getSharedIndex.mockResolvedValue([])
  noteSourceEditorRunCommand.mockReset()
  noteSourceEditorApplyEdit.mockReset()
  noteSourceEditorFocus.mockReset()
  noteSourceEditorScrollToLine.mockReset()
  noteSourceEditorGetSelection.mockReset().mockReturnValue({ from: 0, to: 0 })
  mocks.listPage.mockImplementation((query?: NoteQuery) => {
    const search = query?.search?.toLocaleLowerCase() ?? ''
    const notes = copyMarkdownNoteFixtures().filter(
      (note) =>
        (query?.folder === undefined || note.folder_id === query.folder) &&
        (search === '' ||
          note.title.toLocaleLowerCase().includes(search) ||
          note.content_text.toLocaleLowerCase().includes(search)),
    )
    return Promise.resolve(notePage(notes))
  })
  mocks.listFolders.mockResolvedValue(foldersCopy())
  mocks.get.mockImplementation((id: number) => {
    const note = copyMarkdownNoteFixtures().find((item) => item.id === id)
    return Promise.resolve(toNoteDetail(required(note, `笔记 ${String(id)}`)))
  })
  mocks.listStyles.mockImplementation(() => Promise.resolve(styleFixtures()))
  exportMocks.exportNoteMarkdown.mockReset().mockReturnValue('项目决策记录.md')
  exportMocks.exportFolderZip.mockReset().mockReturnValue({ fileName: '工作.zip', count: 2 })
  useSnackbarState().dismiss()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.innerHTML = ''
})

describe('NotesView', () => {
  it('文档头只保留面包屑、保存状态、视图切换与带文字主操作，格式工具栏按四组渲染', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    // 页面级页头已移除：标题、副标题与页头新建按钮都不再渲染。
    expect(wrapper.find('.notes-view-header').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-create"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-create-browser"]').exists()).toBe(true)

    // 文档头面包屑只到文件夹层级：全部笔记 / 工作 / 项目，不再包含笔记名。
    const header = wrapper.get('.notes-editor-doc-header')
    const breadcrumb = header.get('[data-test="note-breadcrumb"]')
    expect(breadcrumb.text()).toContain('全部笔记')
    expect(breadcrumb.text()).toContain('工作')
    expect(breadcrumb.text()).toContain('项目')
    expect(breadcrumb.text()).not.toContain('项目决策记录')
    // 正文区不再渲染标题输入框，标题只保留在侧栏。
    expect(wrapper.find('[data-test="notes-title-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="notes-title-input"]').exists()).toBe(false)
    expect(wrapper.find('input[data-test="note-title"]').exists()).toBe(false)

    // 保存状态跟随正文草稿切换。
    expect(header.get('[data-test="note-save-status"]').text()).toContain('已保存')
    await dirtyEditor(wrapper)
    expect(header.get('[data-test="note-save-status"]').text()).toContain('未保存')

    // 保存是整页唯一填充色主操作，带文字与快捷键提示。
    const save = header.get('[data-test="note-save"]')
    expect(save.classes()).toContain('v-btn--variant-flat')
    expect(save.text()).toContain('保存笔记')
    expect(save.text()).toContain('Ctrl + S')
    expect(save.attributes('aria-keyshortcuts')).toBe('Control+S Meta+S')
    expect(wrapper.findAll('.v-btn--variant-flat')).toHaveLength(1)

    // 插件与删除已并入侧栏右键菜单，文档头不再有「更多操作」。
    expect(wrapper.find('[data-test="note-more-menu"]').exists()).toBe(false)
    expect(document.querySelector('[data-test="note-menu-style-1"]')).toBeNull()
    expect(document.querySelector('[data-test="note-menu-delete-1"]')).toBeNull()
    await openNoteMenu(wrapper, 1)
    expect(document.querySelector('[data-test="note-menu-style-1"]')).not.toBeNull()
    expect(document.querySelector('[data-test="note-menu-delete-1"]')).not.toBeNull()

    // 格式工具栏：历史组在最左，共五组胶囊（末尾为插入笔记链接）。
    const formatBar = wrapper.get('.notes-editor-format-bar')
    expect(formatBar.attributes('role')).toBe('toolbar')
    expect(
      formatBar
        .findAll('.v-btn-group')
        .map((group) => group.findAll('button').map((button) => button.attributes('data-test'))),
    ).toEqual([
      ['note-toolbar-undo', 'note-toolbar-redo'],
      [
        'note-toolbar-bold',
        'note-toolbar-italic',
        'note-toolbar-strikethrough',
        'note-toolbar-heading',
      ],
      ['note-toolbar-bulletList', 'note-toolbar-orderedList'],
      ['note-toolbar-blockquote', 'note-toolbar-codeBlock'],
      ['note-toolbar-insert-note-link'],
    ])

    // 工具栏原元信息位改为目录按钮：edit 模式禁用并给出外层提示。
    expect(formatBar.find('.notes-editor-meta').exists()).toBe(false)
    const tocToggle = wrapper.get('[data-test="note-toc-toggle"]')
    expect(tocToggle.attributes('disabled')).toBeDefined()
    expect(tocToggle.attributes('aria-label')).toBe('目录')
    expect(tocToggle.attributes('aria-pressed')).toBe('false')
    expect(tocToggle.attributes('aria-keyshortcuts')).toBe('Control+Alt+O Meta+Alt+O')
    expect(wrapper.get('.notes-editor-toc-toggle-wrap').attributes('title')).toBe(
      '编辑模式下不可用，请切换到预览或分屏',
    )

    // 字数统计复用编辑器状态条，跟随当前草稿。
    const content = '尚未保存的正文'
    expect(wrapper.findComponent(NoteSourceEditor).props('meta')).toBe(
      `${String(content.split('\n').length)} 行 · ${String(content.length)} 字`,
    )

    // 所有图标按钮都有悬浮提示，且与无障碍名称一致。
    const testIds = [
      ...[
        'bold',
        'italic',
        'strikethrough',
        'heading',
        'bulletList',
        'orderedList',
        'blockquote',
        'codeBlock',
      ].map((command) => `note-toolbar-${command}`),
      'note-toolbar-undo',
      'note-toolbar-redo',
      'note-toolbar-insert-note-link',
      'note-toc-toggle',
      'note-view-edit',
      'note-view-preview',
      'note-view-split',
      'note-save',
    ]
    for (const testId of testIds) {
      const button = wrapper.get(`[data-test="${testId}"]`)
      expect(button.attributes('title'), testId).toBe(button.attributes('aria-label'))
      expect(button.attributes('title'), testId).not.toBe('')
    }
    wrapper.unmount()
  })

  it('文档头公开开关显示当前公开状态并 PATCH is_public，不影响已保存文案', async () => {
    const detail = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      is_public: true,
    }
    mocks.get.mockResolvedValueOnce(detail)
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="note-share-badge"]').text()).toContain('已公开')
    expect(saveStatus(wrapper)).toContain('已保存')
    mocks.update.mockResolvedValueOnce({ ...detail, is_public: false })
    const toggle = wrapper.findComponent(VSwitch)
    toggle.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(1, { is_public: false })
    expect(wrapper.find('[data-test="note-share-badge"]').exists()).toBe(false)
    expect(saveStatus(wrapper)).toContain('已保存')
    wrapper.unmount()
  })

  it('文件夹公开时其下笔记抬头显示继承公开并禁用开关，取消文件夹公开后实时回落', async () => {
    const folders = foldersCopy().map((folder) =>
      folder.id === 1 ? { ...folder, is_public: true } : folder,
    )
    mocks.listFolders.mockResolvedValueOnce(folders)
    mocks.updateFolder.mockResolvedValueOnce({ ...at(folders, 0), is_public: false })
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="note-share-badge"]').text()).toContain('已公开（继承）')
    const toggle = wrapper.findComponent(NoteShareToggle)
    expect(toggle.props('inheritedPublic')).toBe(true)
    expect(toggle.props('inheritedFolderName')).toBe('工作')
    const switchWrapper = wrapper.findComponent(VSwitch)
    expect(switchWrapper.props('disabled')).toBe(true)
    expect(switchWrapper.props('modelValue')).toBe(true)
    expect(saveStatus(wrapper)).toContain('已保存')

    await store.updateFolder(1, { is_public: false })
    await flushPromises()
    expect(wrapper.find('[data-test="note-share-badge"]').exists()).toBe(false)
    expect(wrapper.findComponent(VSwitch).props('disabled')).toBe(false)
    expect(wrapper.findComponent(VSwitch).props('modelValue')).toBe(false)
    wrapper.unmount()
  })

  it('面包屑在父级文件夹缺失时只保留已知层级', async () => {
    // 父级文件夹不在列表中时，链路在缺失处截断，其余层级照常显示。
    mocks.listFolders.mockResolvedValueOnce(foldersCopy().filter((folder) => folder.id !== 1))
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    const breadcrumb = wrapper.get('[data-test="note-breadcrumb"]')
    expect(breadcrumb.text()).toContain('全部笔记')
    expect(breadcrumb.text()).toContain('项目')
    expect(breadcrumb.text()).not.toContain('项目决策记录')
    expect(breadcrumb.text()).not.toContain('工作')
    wrapper.unmount()
  })

  it('面包屑在文件夹父链成环时提前截断而不死循环', async () => {
    // 文件夹 1↔2 互指成环；不依赖树展开，直接用路由打开位于文件夹 2 的笔记。
    const folders = folderFixtures.map((folder) =>
      folder.id === 1
        ? { ...folder, parent_id: 2 }
        : folder.id === 2
          ? { ...folder, parent_id: 1 }
          : folder,
    )
    mocks.listFolders.mockResolvedValueOnce(folders)
    const { wrapper } = await mountView('/notes?note=1')
    await flushPromises()

    const breadcrumb = wrapper.get('[data-test="note-breadcrumb"]')
    expect(breadcrumb.text()).toContain('全部笔记')
    expect(breadcrumb.text()).toContain('工作')
    expect(breadcrumb.text()).toContain('项目')
    wrapper.unmount()
  })

  it('三态展示模式正确切换编辑与预览，分屏实时同步草稿', async () => {
    mocks.get.mockResolvedValueOnce({
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      resolved_plugins: { math_katex: true, mermaid: false, html_style: false },
    })
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(true)
    expect(wrapper.findComponent(NotePreview).exists()).toBe(false)
    expect(wrapper.get('.notes-document').classes()).toContain('notes-document-edit')

    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(false)
    expect(wrapper.findComponent(NotePreview).props('pluginKeys')).toEqual(['math_katex'])
    expect(wrapper.get('.notes-document').classes()).toContain('notes-document-preview')
    expect(wrapper.find('[data-test="note-breadcrumb"]').text()).toContain('项目')
    for (const command of ['bold', 'italic', 'undo', 'redo']) {
      expect(
        wrapper.get(`[data-test="note-toolbar-${command}"]`).attributes('disabled'),
      ).toBeDefined()
    }
    expect(
      wrapper.get('[data-test="note-toolbar-insert-note-link"]').attributes('disabled'),
    ).toBeDefined()

    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.notes-editor-body-split').exists()).toBe(true)
    expect(wrapper.get('.notes-document').classes()).toContain('notes-document-split')
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(true)
    expect(wrapper.findComponent(NotePreview).exists()).toBe(true)
    wrapper.findComponent(NoteSourceEditor).vm.$emit('update:content', '# 分屏新正文')
    await flushPromises()
    expect(wrapper.findComponent(NotePreview).props('content')).toBe('# 分屏新正文')
    expect(saveStatus(wrapper)).toContain('未保存')

    await wrapper.get('[data-test="note-view-edit"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(true)
    expect(wrapper.findComponent(NotePreview).exists()).toBe(false)
    expect(wrapper.get('.notes-document').classes()).toContain('notes-document-edit')
    expect(wrapper.find('[data-test="note-breadcrumb"]').text()).toContain('项目')
    wrapper.unmount()
  })

  it('左侧树只对当前笔记显示已保存与未保存状态', async () => {
    const { wrapper } = await mountView()
    expect(wrapper.find('[data-test="note-saved-indicator"]').exists()).toBe(false)
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    const indicator = wrapper.get('[data-test="note-saved-indicator"]')
    expect(indicator.attributes('title')).toBe('已保存')
    expect(wrapper.findAll('[data-test="note-saved-indicator"]')).toHaveLength(1)
    expect(
      indicator.element.closest('.notes-tree-note-row')?.querySelector('button')?.textContent,
    ).toBe('项目决策记录')

    await dirtyEditor(wrapper)
    expect(indicator.attributes('title')).toBe('有未保存修改')
    expect(wrapper.find('.notes-editor-doc-header .v-chip').exists()).toBe(false)
    wrapper.unmount()
  })

  it('注册受保护导航路由，渲染合并树并打开带插件解析结果的详情', async () => {
    const { wrapper, store } = await mountView()
    const route = router.options.routes
      .find((item) => item.path === '/')
      ?.children?.find((item) => item.name === 'notes')
    expect(route).toMatchObject({
      path: 'notes',
      meta: { requiresAuth: true, title: 'nav.notes', showInNav: true },
    })
    expect(wrapper.text()).toContain('工作')
    expect(wrapper.text()).toContain('项目决策记录')
    expect(wrapper.text()).toContain('选择一篇笔记开始编辑')

    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(mocks.get).toHaveBeenCalledWith(1)
    expect(wrapper.get('[data-test="note-breadcrumb"]').text()).toContain('项目')
    expect(saveStatus(wrapper)).toContain('已保存')
    expect(wrapper.find('[data-test="note-folder"]').exists()).toBe(false)
    expect(store.activeDetail?.resolved_plugins).toEqual({
      math_katex: false,
      mermaid: false,
      html_style: false,
    })
    wrapper.unmount()
  })

  it('格式工具栏透传全部命令，并随删除操作禁用', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const toolbar = wrapper.get('.notes-editor-format-bar')
    expect(toolbar.attributes('role')).toBe('toolbar')
    const commands = [
      'undo',
      'redo',
      'bold',
      'italic',
      'strikethrough',
      'heading',
      'bulletList',
      'orderedList',
      'blockquote',
      'codeBlock',
    ]
    for (const command of commands) {
      await wrapper.get(`[data-test="note-toolbar-${command}"]`).trigger('click')
    }
    expect(noteSourceEditorRunCommand.mock.calls).toEqual(commands.map((command) => [command]))

    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-delete-1')
    const deletion = deferred<unknown>()
    mocks.remove.mockReturnValueOnce(deletion.promise)
    await clickDocument('note-delete-confirm')
    expect(wrapper.get('[data-test="note-toolbar-bold"]').attributes('disabled')).toBeDefined()
    deletion.reject(apiError('删除失败'))
    await flushPromises()
    expect(wrapper.get('[data-test="note-toolbar-bold"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-test="note-source-editor-stub"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('移动端保留浏览面板入口与四组格式工具，插件与删除在右键菜单中可达', async () => {
    display.smAndDown = true
    const { wrapper } = await mountView()
    // 移动端浏览面板入口归位到文档头，无草稿时也必须可用。
    const browserOpen = wrapper.get('[data-test="notes-browser-open"]')
    expect(browserOpen.element.closest('.notes-editor-doc-header')).not.toBeNull()
    expect(browserOpen.attributes('aria-label')).toBe('打开笔记浏览面板')
    await browserOpen.trigger('click')
    await flushPromises()
    await expandAllFolders()
    await clickDocument('note-select-1')
    await flushPromises()

    expect(wrapper.findAll('.notes-editor-format-bar [data-test^="note-toolbar-"]')).toHaveLength(
      11,
    )
    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.notes-editor-body-split-mobile').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-source-editor-stub"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-preview-stub"]').exists()).toBe(true)
    const save = wrapper.get('[data-test="note-save"]')
    expect(save.isVisible()).toBe(true)
    expect(save.attributes('disabled')).toBeUndefined()

    // 移动端浏览面板在选中后关闭，重新打开才能访问侧栏右键菜单。
    await wrapper.get('[data-test="notes-browser-open"]').trigger('click')
    await flushPromises()
    await expandAllFolders()
    const mobileRow = document.querySelector('[data-test="note-select-1"]')
    if (!(mobileRow instanceof HTMLElement)) {
      throw new Error('找不到移动端笔记行')
    }
    openContextMenu(mobileRow)
    await flushPromises()
    for (const testId of ['note-menu-style-1', 'note-menu-delete-1']) {
      const item = document.querySelector(`[data-test="${testId}"]`)
      expect(item, testId).not.toBeNull()
      expect(item?.textContent.trim(), testId).not.toBe('')
    }
    wrapper.unmount()
  })

  it('源码编辑器保持正文受控，预览只接收详情中值为 true 的插件键', async () => {
    const detail = toNoteDetail(at(copyMarkdownNoteFixtures(), 0))
    mocks.get.mockResolvedValueOnce({
      ...detail,
      resolved_plugins: { math_katex: true, mermaid: false, html_style: true },
      resolved_styles: [
        {
          id: 11,
          name: '无 CSS 样式',
          is_global: false,
          updated_at: '2026-12-03T08:00:00Z',
        },
      ],
    })
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe('')

    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe(detail.content_md)
    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NotePreview).props('pluginKeys')).toEqual([
      'html_style',
      'math_katex',
    ])
    expect(wrapper.findComponent(NotePreview).props('resolvedStyleCssList')).toEqual([''])
    wrapper.unmount()
  })

  it('文件夹样式对话框多选应用样式并刷新当前笔记详情', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const detailCalls = mocks.get.mock.calls.length
    await clickFolderAction(wrapper, 'folder-style', 1)
    await flushPromises()
    expect(document.body.textContent).toContain('样式设置 · 文件夹“工作”')

    document.querySelector<HTMLInputElement>('[data-test="style-picker-check-11"]')?.click()
    await flushPromises()
    mocks.updateFolder.mockResolvedValueOnce({ ...at(folderFixtures, 0), style_ids: [11] })
    await clickDocument('style-picker-apply')
    await flushPromises()

    expect(mocks.updateFolder).toHaveBeenCalledWith(1, { style_ids: [11] })
    expect(mocks.get.mock.calls.length).toBe(detailCalls + 1)
    expect(useSnackbarState().state.message).toContain('已应用到文件夹“工作”')
    wrapper.unmount()
  })

  it('笔记样式对话框应用多选样式并保留未保存正文', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const editorElement = wrapper.get('[data-test="note-source-editor-stub"]').element
    await dirtyEditor(wrapper, '尚未保存的正文')

    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-style-1')
    await flushPromises()
    expect(document.body.textContent).toContain('样式设置 · 笔记“项目决策记录”')
    document.querySelector<HTMLInputElement>('[data-test="style-picker-check-11"]')?.click()
    await flushPromises()
    mocks.update.mockResolvedValueOnce({
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      style_ids: [11],
      resolved_styles: [at(styleFixtures(), 0)],
    })
    await clickDocument('style-picker-apply')
    await flushPromises()

    expect(mocks.update).toHaveBeenCalledWith(1, { style_ids: [11] })
    expect(wrapper.get('[data-test="note-source-editor-stub"]').element).toBe(editorElement)
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe('尚未保存的正文')
    expect(saveStatus(wrapper)).toContain('未保存')
    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NotePreview).props('resolvedStyleCssList')).toEqual([
      '.paper{font-size:14px}',
    ])
    wrapper.unmount()
  })

  it('默认全部折叠、手动展开与全量笔记本地搜索', async () => {
    const { wrapper } = await mountView(undefined, { expandFolders: false })
    expect(wrapper.find('[data-test="note-create-browser"]').exists()).toBe(true)
    expect(wrapper.find('.notes-browser-toolbar h2').exists()).toBe(false)

    // 首次加载默认折叠：一级文件夹与根目录笔记可见，子层级与文件夹内笔记不可见。
    expect(wrapper.find('[data-test="folder-select-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="folder-select-2"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-select-2"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-select-3"]').exists()).toBe(true)

    // 手动展开只显示直接子层级，深层笔记仍保持折叠。
    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    expect(wrapper.find('[data-test="folder-select-2"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-select-2"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(false)

    // 再次点击折叠回去，子层级重新隐藏。
    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    expect(wrapper.find('[data-test="folder-select-2"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-select-2"]').exists()).toBe(false)

    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    await wrapper.get('[data-test="folder-toggle-2"]').trigger('click')
    // 单击文件夹名同时选中并切换折叠：选中 folder 1 后它被折叠，再展开以继续查看内容。
    await wrapper.get('[data-test="folder-select-1"]').trigger('click')
    expect(wrapper.find('[data-test="note-select-2"]').exists()).toBe(false)
    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    expect(wrapper.find('[data-test="note-select-2"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(true)
    expect(mocks.listPage).toHaveBeenCalledTimes(1)

    field(wrapper, 'notes-search').vm.$emit('update:modelValue', '会议')
    await flushPromises()
    expect(mocks.listPage).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="note-select-2"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('搜索时暂不排序')
    field(wrapper, 'notes-search').vm.$emit('update:modelValue', null)
    await flushPromises()
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('打开笔记自动展开父文件夹链，根目录笔记不触发展开', async () => {
    // 深链打开深层笔记：工作 > 项目 > 项目决策记录，整条祖先链被展开。
    const opened = await mountView('/notes?note=1', { expandFolders: false })
    expect(opened.store.activeNoteId).toBe(1)
    expect(opened.wrapper.get('[data-test="folder-toggle-1"]').attributes('aria-expanded')).toBe(
      'true',
    )
    expect(opened.wrapper.get('[data-test="folder-toggle-2"]').attributes('aria-expanded')).toBe(
      'true',
    )
    expect(opened.wrapper.find('[data-test="note-select-1"]').exists()).toBe(true)
    opened.wrapper.unmount()

    // 根目录笔记没有文件夹链：所有文件夹保持默认折叠。
    const root = await mountView('/notes?note=3', { expandFolders: false })
    expect(root.store.activeNoteId).toBe(3)
    expect(root.wrapper.find('[data-test="note-select-3"]').exists()).toBe(true)
    expect(root.wrapper.get('[data-test="folder-toggle-1"]').attributes('aria-expanded')).toBe(
      'false',
    )
    expect(root.wrapper.get('[data-test="folder-toggle-3"]').attributes('aria-expanded')).toBe(
      'false',
    )
    expect(root.wrapper.find('[data-test="folder-select-2"]').exists()).toBe(false)
    root.wrapper.unmount()
  })

  it('同文件夹内切换笔记重新展开父文件夹链，根目录笔记不额外展开', async () => {
    const { wrapper, store } = await mountView('/notes?note=1', { expandFolders: false })
    const toggle = (id: number): Omit<DOMWrapper<Element>, 'exists'> =>
      wrapper.get(`[data-test="folder-toggle-${String(id)}"]`)
    expect(toggle(1).attributes('aria-expanded')).toBe('true')

    // 手动折叠工作目录后，打开同属该目录的另一篇笔记会重新展开父链。
    await toggle(1).trigger('click')
    expect(toggle(1).attributes('aria-expanded')).toBe('false')
    await store.fetchDetail(2)
    await flushPromises()
    expect(store.activeNoteId).toBe(2)
    expect(toggle(1).attributes('aria-expanded')).toBe('true')

    // 切到根目录笔记：不展开任何文件夹，手动状态保持。
    await toggle(1).trigger('click')
    expect(toggle(1).attributes('aria-expanded')).toBe('false')
    await store.fetchDetail(3)
    await flushPromises()
    expect(store.activeNoteId).toBe(3)
    expect(toggle(1).attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })

  it('文件夹新增默认折叠、删除清理且保留手动展开状态', async () => {
    const { wrapper, store } = await mountView(undefined, { expandFolders: false })
    const collapsedIds = (): number[] =>
      [...(wrapper.findComponent(NotesTreeLevel).props('collapsedFolderIds') as Set<number>)].sort(
        (left, right) => left - right,
      )
    expect(collapsedIds()).toEqual([1, 2, 3])

    // 手动展开工作目录后，集合中只剩深层与另一个根目录。
    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    expect(collapsedIds()).toEqual([2, 3])

    const created: Folder = {
      ...at(folderFixtures, 0),
      id: 4,
      name: '归档',
      position: 2,
    }
    mocks.createFolder.mockResolvedValueOnce(created)
    await store.createFolder({ name: '归档', parent_id: null })
    await flushPromises()
    // 新增文件夹默认折叠，已被用户展开的工作目录不受影响。
    expect(collapsedIds()).toEqual([2, 3, 4])

    mocks.removeFolder.mockResolvedValueOnce(undefined)
    await store.removeFolder(3)
    await flushPromises()
    // 已删除的文件夹从集合清理，其余状态保持。
    expect(collapsedIds()).toEqual([2, 4])
    wrapper.unmount()
  })

  it('侧栏头部提供标题与计数，新建笔记与新建文件夹并排，搜索提示就地显示且底部提示仅非搜索态出现', async () => {
    const { wrapper } = await mountView()
    const header = wrapper.get('.notes-browser-header')
    expect(header.get('[data-test="browser-view-mine"]').text()).toBe('我的笔记')
    expect(header.get('[data-test="browser-view-shared"]').text()).toBe('共享笔记')
    expect(header.text()).toContain('共 3 篇')

    // 搜索框内嵌弱化，右侧补快捷键提示；搜索行只保留搜索框本身。
    expect(wrapper.get('.notes-browser-search').text()).toContain('Ctrl + Shift + F')
    expect(field(wrapper, 'notes-search').find('input').attributes('aria-keyshortcuts')).toBe(
      'Control+Shift+F Meta+Shift+F',
    )
    expect(wrapper.find('.notes-browser-search-row [data-test="folder-create"]').exists()).toBe(
      false,
    )

    // 新建笔记是主操作：按钮内不再渲染快捷键徽标，键位改由 tooltip、面板与 aria 承载。
    const create = wrapper.get('[data-test="note-create-browser"]')
    expect(create.element.tagName).toBe('BUTTON')
    expect(create.classes()).toContain('notes-browser-create')
    expect(create.find('.mdi-note-plus-outline').exists()).toBe(true)
    expect(create.text()).toBe('新建笔记')
    expect(create.find('.notes-browser-shortcut').exists()).toBe(false)
    expect(create.attributes('title')).toBeUndefined()
    expect(create.attributes('aria-keyshortcuts')).toBe('Control+Alt+N Meta+Alt+N')

    // 新建文件夹与新建笔记并排等宽、同配色，用文件夹图标并补齐快捷键标注。
    const folderCreate = wrapper.get('[data-test="folder-create"]')
    expect(folderCreate.element.tagName).toBe('BUTTON')
    expect(folderCreate.classes()).toContain('notes-browser-create')
    expect(folderCreate.classes()).not.toContain('notes-browser-create-secondary')
    expect(folderCreate.find('.mdi-folder-plus-outline').exists()).toBe(true)
    expect(folderCreate.text()).toBe('新建文件夹')
    expect(folderCreate.find('.notes-browser-shortcut').exists()).toBe(false)
    expect(folderCreate.attributes('title')).toBeUndefined()
    expect(folderCreate.attributes('aria-keyshortcuts')).toBe('Control+Alt+F Meta+Alt+F')
    expect(folderCreate.element.parentElement).toBe(create.element.parentElement)

    // 非搜索态：只显示底部拖拽提示，不显示输入框下方的就地提示。
    expect(wrapper.get('.notes-browser-hint').text()).toContain('拖动笔记或文件夹')
    expect(wrapper.find('.notes-browser-search-hint').exists()).toBe(false)

    field(wrapper, 'notes-search').vm.$emit('update:modelValue', '会议')
    await flushPromises()
    expect(wrapper.find('.notes-browser-hint').exists()).toBe(false)
    const searchHint = wrapper.get('.notes-browser-search-hint')
    expect(searchHint.text()).toContain('搜索时暂不排序')
    expect(searchHint.element.closest('.notes-browser-toolbar')).not.toBeNull()
    wrapper.unmount()
  })

  it('笔记页 Ctrl/Cmd+Alt+N 新建草稿，浏览器保留的 Ctrl/Cmd+N 不响应，阻塞浮层打开时拦截但不新建', async () => {
    const { wrapper } = await mountView()
    expect(wrapper.find('[data-test="note-draft-title"]').exists()).toBe(false)

    const reserved = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: 'n',
    })
    window.dispatchEvent(reserved)
    await flushPromises()
    expect(reserved.defaultPrevented).toBe(false)
    expect(wrapper.find('[data-test="note-draft-title"]').exists()).toBe(false)

    const create = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      altKey: true,
      ctrlKey: true,
      key: 'n',
    })
    window.dispatchEvent(create)
    await flushPromises()
    expect(create.defaultPrevented).toBe(true)
    expect(wrapper.find('[data-test="note-draft-title"]').exists()).toBe(true)
    wrapper.unmount()

    const second = await mountView()
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay--active'
    overlay.innerHTML = '<div role="dialog"></div>'
    document.body.append(overlay)
    const blocked = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      altKey: true,
      ctrlKey: true,
      key: 'n',
    })
    window.dispatchEvent(blocked)
    await flushPromises()
    expect(blocked.defaultPrevented).toBe(true)
    expect(second.wrapper.find('[data-test="note-draft-title"]').exists()).toBe(false)
    overlay.remove()
    second.wrapper.unmount()
  })

  it('笔记页 Ctrl/Cmd+Alt+F 在当前选中文件夹新建文件夹草稿，并登记页面快捷键', async () => {
    const { wrapper, store } = await mountView()
    const uiStore = useUiStore()
    expect(uiStore.registeredShortcuts).toEqual(
      expect.arrayContaining([
        { id: 'notesSearch', scope: 'page' },
        { id: 'notesNew', scope: 'page' },
        { id: 'notesNewFolder', scope: 'page' },
        { id: 'saveNote', scope: 'page' },
        { id: 'rename', scope: 'page' },
        { id: 'noteOpen', scope: 'page' },
        { id: 'folderToggle', scope: 'page' },
      ]),
    )
    store.filters.folder = 1
    await flushPromises()

    const createFolder = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      altKey: true,
      ctrlKey: true,
      key: 'f',
    })
    window.dispatchEvent(createFolder)
    await flushPromises()
    expect(createFolder.defaultPrevented).toBe(true)
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="folder-draft-title"]').exists()).toBe(true)
    wrapper.unmount()
    expect(uiStore.registeredShortcuts).toEqual([])
  })

  it('笔记页 Ctrl/Cmd+Shift+F 聚焦并全选搜索框，移动端无浏览面板时安全忽略', async () => {
    const { wrapper, store } = await mountView()
    store.filters.search = '会议'
    await flushPromises()
    const input = wrapper.get('[data-test="notes-search"] input').element
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('找不到笔记搜索输入框')
    }

    const focusEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      shiftKey: true,
      key: 'f',
    })
    window.dispatchEvent(focusEvent)
    await flushPromises()
    expect(focusEvent.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(2)

    input.blur()
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay--active'
    overlay.innerHTML = '<div role="dialog"></div>'
    document.body.append(overlay)
    const blocked = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      shiftKey: true,
      key: 'f',
    })
    window.dispatchEvent(blocked)
    await flushPromises()
    expect(blocked.defaultPrevented).toBe(true)
    expect(document.activeElement).not.toBe(input)
    overlay.remove()
    wrapper.unmount()

    display.smAndDown = true
    const mobile = await mountView()
    const mobileEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      shiftKey: true,
      key: 'f',
    })
    window.dispatchEvent(mobileEvent)
    await flushPromises()
    expect(mobileEvent.defaultPrevented).toBe(true)
    expect(mobile.wrapper.find('[data-test="notes-search"]').exists()).toBe(false)
    mobile.wrapper.unmount()
  })

  it('页面 F2 重命名当前打开笔记、焦点所在行与筛选中的文件夹，浮层与行内标题时忽略', async () => {
    const { wrapper } = await mountView()

    // 焦点在文件夹行的折叠按钮上：解析所属节点并重命名该文件夹。
    const folderToggle = wrapper.get('[data-test="folder-toggle-1"]')
    ;(folderToggle.element as HTMLElement).focus()
    const folderFocusEvent = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(folderFocusEvent)
    await flushPromises()
    expect(folderFocusEvent.defaultPrevented).toBe(true)
    expect(wrapper.find('[data-test="folder-name-1"]').exists()).toBe(true)

    // 行内标题输入框聚焦时忽略 F2，不重复触发也不拦截默认行为。
    const inlineInput = wrapper.get('[data-test="folder-name-1"]')
    ;(inlineInput.element as HTMLElement).focus()
    const inlineEvent = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
    })
    inlineInput.element.dispatchEvent(inlineEvent)
    await flushPromises()
    expect(inlineEvent.defaultPrevented).toBe(false)
    await wrapper.get('[data-test="folder-name-1-cancel"]').trigger('click')
    await flushPromises()

    // 焦点在页面空白且已打开笔记：回退重命名当前笔记。
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    const noteFallback = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(noteFallback)
    await flushPromises()
    expect(noteFallback.defaultPrevented).toBe(true)
    expect(wrapper.find('[data-test="note-title-1"]').exists()).toBe(true)
    await wrapper.get('[data-test="note-title-1-cancel"]').trigger('click')
    await flushPromises()

    // 阻塞浮层打开时不响应 F2。
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay--active'
    overlay.innerHTML = '<div role="dialog"></div>'
    document.body.append(overlay)
    const blocked = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(blocked)
    await flushPromises()
    expect(blocked.defaultPrevented).toBe(false)
    expect(wrapper.find('[data-test="note-title-1"]').exists()).toBe(false)
    overlay.remove()
    wrapper.unmount()

    // 无打开笔记时回退到筛选中的文件夹；无任何目标时仅拦截。
    const folderTarget = await mountView()
    const noTarget = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(noTarget)
    await flushPromises()
    expect(noTarget.defaultPrevented).toBe(true)
    expect(folderTarget.wrapper.find('[data-test^="folder-name-"]').exists()).toBe(false)

    const otherKey = new KeyboardEvent('keydown', {
      key: 'F3',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(otherKey)
    expect(otherKey.defaultPrevented).toBe(false)

    folderTarget.store.filters.folder = 1
    await flushPromises()
    const folderFallback = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(folderFallback)
    await flushPromises()
    expect(folderFallback.defaultPrevented).toBe(true)
    expect(folderTarget.wrapper.find('[data-test="folder-name-1"]').exists()).toBe(true)
    folderTarget.wrapper.unmount()
  })

  it('首次加载显示骨架，列表与文件夹失败分别展示并支持重试', async () => {
    mocks.listPage.mockRejectedValueOnce(apiError('笔记加载失败'))
    mocks.listFolders.mockRejectedValueOnce(apiError('文件夹加载失败'))
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('笔记加载失败')
    expect(wrapper.text()).toContain('文件夹加载失败')

    const retries = wrapper.findAll('button').filter((button) => button.text() === '重试')
    expect(retries.length).toBeGreaterThanOrEqual(2)
    for (const retry of retries) {
      await retry.trigger('click')
      await flushPromises()
    }
    await expandAllFolders()
    expect(wrapper.text()).not.toContain('笔记加载失败')
    expect(wrapper.text()).not.toContain('文件夹加载失败')
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('首次骨架、后台刷新进度与保留旧内容的内联错误均可恢复', async () => {
    const initialNotes = deferred<Note[]>()
    const initialFolders = deferred<Folder[]>()
    mocks.listPage.mockReturnValueOnce(initialNotes.promise)
    mocks.listFolders.mockReturnValueOnce(initialFolders.promise)
    const { wrapper, store } = await mountView()
    expect(wrapper.findAllComponents({ name: 'VSkeletonLoader' }).length).toBeGreaterThanOrEqual(1)
    initialNotes.resolve(notePage(copyMarkdownNoteFixtures()))
    initialFolders.resolve(foldersCopy())
    await flushPromises()
    await expandAllFolders()
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(true)

    const refreshing = deferred<Note[]>()
    mocks.listPage.mockReturnValueOnce(refreshing.promise)
    const refresh = store.fetchNotes()
    await flushPromises()
    expect(wrapper.find('.notes-browser .v-progress-linear').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(true)
    refreshing.reject(apiError('后台刷新失败'))
    await expect(refresh).rejects.toMatchObject({ message: '后台刷新失败' })
    await flushPromises()
    expect(wrapper.text()).toContain('后台刷新失败')
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(true)
    const retry = wrapper
      .findAll('.notes-browser .v-alert button')
      .find((button) => button.text() === '重试')
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('后台刷新失败')
    wrapper.unmount()
  })

  it('新建校验标题，确认标题即创建空正文笔记并补取详情，后续正文走更新保存', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="folder-select-1"]').trigger('click')
    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    const draftRow = wrapper.get('[data-test="note-draft-row"]')
    expect(draftRow.element.parentElement?.getAttribute('data-node-id')).toBe('1')
    expect(draftRow.element.previousElementSibling?.getAttribute('data-test')).toBe(
      'notes-tree-folder-1',
    )
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('请输入笔记标题。')
    expect(mocks.create).not.toHaveBeenCalled()

    const created: Note = {
      ...at(copyMarkdownNoteFixtures(), 0),
      id: 4,
      folder_id: 1,
      title: '新笔记',
      content_md: '',
      content_text: '',
    }
    const request = deferred<Note>()
    mocks.create.mockReturnValueOnce(request.promise)
    mocks.get.mockResolvedValueOnce(toNoteDetail(created))
    await commitDraftTitle(wrapper, '  新笔记  ')
    // 创建未完成时点击保存按钮不重复提交。
    await wrapper.get('[data-test="note-save"]').trigger('click')
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.create).toHaveBeenCalledWith({
      title: '新笔记',
      content_md: '',
      folder_id: 1,
    })
    request.resolve(created)
    await flushPromises()

    expect(mocks.get).toHaveBeenCalledWith(4)
    expect(store.activeDetail?.resolved_plugins).toEqual({
      math_katex: false,
      mermaid: false,
      html_style: false,
    })
    expect(useSnackbarState().state.message).toBe('笔记已创建。')
    expect(wrapper.get('[data-test="note-select-4"]').text()).toContain('新笔记')
    expect(wrapper.find('[data-test="note-draft-row"]').exists()).toBe(false)
    expect(saveStatus(wrapper)).toContain('已保存')

    await dirtyEditor(wrapper, '# 新正文')
    const updated = { ...toNoteDetail(created), content_md: '# 新正文' }
    mocks.update.mockResolvedValueOnce(updated)
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(4, {
      title: '新笔记',
      content_md: '# 新正文',
      folder_id: 1,
      expected_version: 0,
    })
    expect(useSnackbarState().state.message).toBe('笔记修改已保存。')
    wrapper.unmount()
  })

  it('已有笔记无修改不提交，保存更新与失败提示均保留编辑器', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-save"]').trigger('click')
    expect(mocks.update).not.toHaveBeenCalled()

    await dirtyEditor(wrapper, '更新正文')
    const updated = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      title: '项目决策记录',
      content_md: '更新正文',
    }
    mocks.update.mockResolvedValueOnce(updated)
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(1, {
      title: '项目决策记录',
      content_md: '更新正文',
      folder_id: 2,
      expected_version: 0,
    })
    expect(useSnackbarState().state.message).toBe('笔记修改已保存。')
    expect(wrapper.get('[data-test="note-saved-indicator"]').attributes('title')).toBe('已保存')

    await dirtyEditor(wrapper, '失败正文')
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('保存失败')
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe('失败正文')
    expect(saveStatus(wrapper)).toContain('未保存')
    wrapper.unmount()
  })

  it('正文失焦与切换视图立即自动保存，只推进正文基线与版本号，不回写编辑器', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const editor = wrapper.findComponent(NoteSourceEditor)
    const detail = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      content_md: '自动保存正文',
      version: 1,
    }
    const request = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(request.promise)

    await dirtyEditor(wrapper, '自动保存正文')
    expect(saveStatus(wrapper)).toContain('未保存')
    await wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(1, {
      content_md: '自动保存正文',
      expected_version: 0,
    })
    const status = wrapper.get('[data-test="note-save-status"]')
    expect(status.attributes('data-state')).toBe('saving')
    expect(status.text()).toContain('保存中')
    expect(editor.props('content')).toBe('自动保存正文')

    request.resolve(detail)
    await flushPromises()
    expect(status.attributes('data-state')).toBe('saved')
    expect(status.text()).toContain('已保存')
    expect(wrapper.get('.notes-editor-save-status').classes()).toContain(
      'notes-editor-save-status-just-saved',
    )
    expect(wrapper.get('.notes-editor-save-status').attributes('data-just-saved')).toBe('true')
    expect(status.find('.mdi-check-circle-outline').exists()).toBe(true)
    expect(store.byId(1)?.version).toBe(1)
    expect(editor.props('content')).toBe('自动保存正文')

    const second = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(second.promise)
    await dirtyEditor(wrapper, '第二次自动保存')
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    expect(mocks.update).toHaveBeenLastCalledWith(1, {
      content_md: '第二次自动保存',
      expected_version: 1,
    })
    second.resolve({ ...detail, content_md: '第二次自动保存', version: 2 })
    await flushPromises()
    expect(store.byId(1)?.version).toBe(2)
    wrapper.unmount()
  })

  it('自动保存失败时展示离线排队与冲突状态图标与文案', async () => {
    const offline = await mountView()
    await offline.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(offline.wrapper, '离线正文')
    mocks.update.mockRejectedValueOnce(apiError('断网'))
    await offline.wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    const offlineStatus = offline.wrapper.get('[data-test="note-save-status"]')
    expect(offlineStatus.attributes('data-state')).toBe('offline')
    expect(offlineStatus.text()).toContain('离线排队')
    expect(offlineStatus.find('.mdi-cloud-off-outline').exists()).toBe(true)
    offline.wrapper.unmount()

    const conflict = await mountView()
    await conflict.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(conflict.wrapper, '冲突正文')
    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await conflict.wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    const conflictStatus = conflict.wrapper.get('[data-test="note-save-status"]')
    expect(conflictStatus.attributes('data-state')).toBe('conflict')
    expect(conflictStatus.text()).toContain('冲突')
    expect(conflictStatus.find('.mdi-alert-circle-outline').exists()).toBe(false)
    expect(
      conflict.wrapper
        .get('[data-test="note-save-conflict-open"]')
        .find('.mdi-alert-circle-outline')
        .exists(),
    ).toBe(true)
    conflict.wrapper.unmount()
  })

  it('窄屏 xs 下保存状态切换为短文案', async () => {
    display.xs = true
    const mobile = await mountView()
    await mobile.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(mobile.wrapper, '窄屏离线正文')
    mocks.update.mockRejectedValueOnce(apiError('断网'))
    await mobile.wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    const status = mobile.wrapper.get('[data-test="note-save-status"]')
    expect(status.attributes('data-state')).toBe('offline')
    expect(status.text()).toContain('离线')
    expect(status.text()).not.toContain('离线排队')
    mobile.wrapper.unmount()
  })

  it('未打开笔记时保存基线为空，版本号缺失时手动保存直接返回', async () => {
    const { wrapper } = await mountView()
    const vm = wrapper.vm as unknown as {
      savedContent: () => string
      baseVersion: number | null
    }
    expect(vm.savedContent()).toBe('')

    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    vm.baseVersion = null
    await dirtyEditor(wrapper, '无版本正文')
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(mocks.update).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('详情失败可重试，新建后的后台详情失败保留草稿', async () => {
    mocks.get.mockRejectedValueOnce(apiError('详情读取失败'))
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('详情读取失败')
    const retry = wrapper
      .findAll('button')
      .find((button) => button.text() === '重试' && button.element.closest('.notes-editor-panel'))
    await retry?.trigger('click')
    await flushPromises()
    expect(saveStatus(wrapper)).toContain('已保存')
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 0).content_md,
    )

    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    const created = {
      ...at(copyMarkdownNoteFixtures(), 0),
      id: 4,
      title: '保留草稿',
      content_md: '',
      content_text: '',
    }
    mocks.create.mockResolvedValueOnce(created)
    mocks.get.mockRejectedValueOnce(apiError('后台详情失败'))
    await commitDraftTitle(wrapper, '保留草稿')
    await flushPromises()
    expect(wrapper.text()).toContain('后台详情失败')
    expect(wrapper.get('[data-test="note-select-4"]').text()).toContain('保留草稿')
    wrapper.unmount()
  })

  it('新建请求未返回时切到其他笔记，创建结果只更新列表不抢占当前打开内容', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    const created: Note = {
      ...at(copyMarkdownNoteFixtures(), 0),
      id: 4,
      title: '后台创建',
      content_md: '',
      content_text: '',
    }
    const request = deferred<Note>()
    mocks.create.mockReturnValueOnce(request.promise)
    await commitDraftTitle(wrapper, '后台创建')
    mocks.get.mockResolvedValueOnce(toNoteDetail(at(copyMarkdownNoteFixtures(), 1)))
    await wrapper.get('[data-test="note-select-2"]').trigger('click')
    await flushPromises()
    request.resolve(created)
    await flushPromises()

    expect(store.activeNoteId).toBe(2)
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 1).content_md,
    )
    expect(wrapper.get('[data-test="note-select-4"]').text()).toContain('后台创建')
    wrapper.unmount()
  })

  it('顶部新建文件夹与新建笔记共用目标，落在当前选中的文件夹下', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="folder-select-1"]').trigger('click')
    await wrapper.get('[data-test="folder-create"]').trigger('click')

    // 草稿行出现在选中文件夹层级，紧随该层级列表之前。
    const draftRow = wrapper.get('[data-test="folder-draft-row"]')
    expect(draftRow.element.parentElement?.getAttribute('data-node-id')).toBe('1')
    expect(draftRow.element.nextElementSibling?.getAttribute('data-test')).toBe(
      'notes-tree-folder-1',
    )

    const created: Folder = {
      ...at(folderFixtures, 0),
      id: 5,
      name: '子目录',
      parent_id: 1,
      position: 1,
    }
    mocks.createFolder.mockResolvedValueOnce(created)
    const draftInput = wrapper.get('[data-test="folder-draft-title"]')
    await draftInput.setValue('  子目录  ')
    await draftInput.trigger('keydown.enter')
    await flushPromises()
    expect(mocks.createFolder).toHaveBeenCalledWith({ name: '子目录', parent_id: 1 })
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="folder-select-5"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('文件夹新建后可在侧栏内联重命名，移动到… 会禁用自身与后代', async () => {
    const { wrapper } = await mountView()
    // 根级新建文件夹与新建笔记统一走行内草稿：不再弹窗，草稿行出现在根层级。
    await wrapper.get('[data-test="folder-create"]').trigger('click')
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(true)
    expect(document.querySelector('[data-test="folder-name"]')).toBeNull()

    const draftInput = wrapper.get('[data-test="folder-draft-title"]')
    await draftInput.trigger('keydown.enter')
    await flushPromises()
    expect(mocks.createFolder).not.toHaveBeenCalled()
    const draftError = wrapper.get('[data-test="folder-draft-title-error"]')
    expect(draftError.text()).toBe('请输入文件夹名称。')

    const created: Folder = {
      ...at(folderFixtures, 0),
      id: 4,
      name: '归档',
      position: 2,
    }
    mocks.createFolder.mockResolvedValueOnce(created)
    await draftInput.setValue('  归档  ')
    await draftInput.trigger('keydown.enter')
    await flushPromises()
    expect(mocks.createFolder).toHaveBeenCalledWith({ name: '归档', parent_id: null })
    expect(useSnackbarState().state.message).toBe('文件夹已创建。')
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="folder-select-4"]').exists()).toBe(true)

    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-rename-1')
    const input = wrapper.get('[data-test="folder-name-1"]')
    await input.setValue('  新名称  ')
    mocks.updateFolder.mockResolvedValueOnce({ ...folderFixtures[0], name: '新名称' })
    await input.trigger('keydown.enter')
    await flushPromises()
    expect(mocks.updateFolder).toHaveBeenCalledWith(1, { name: '新名称' })
    expect(useSnackbarState().state.message).toBe('文件夹修改已保存。')

    await openFolderMenu(wrapper, 2)
    await clickDocument('folder-menu-move-2')
    expect(document.querySelector('[data-test="folder-move-to-2"]')?.className).toContain(
      'v-list-item--disabled',
    )
    mocks.moveFolder.mockResolvedValueOnce([
      { ...folderFixtures[0], position: 0 },
      { ...folderFixtures[2], position: 1 },
      { ...folderFixtures[1], parent_id: null, position: 2 },
    ])
    await clickDocument('folder-move-to-root')
    expect(mocks.moveFolder).toHaveBeenCalledWith(2, {
      parent_id: null,
      ordered_ids: [1, 3, 4, 2],
    })
    expect(useSnackbarState().state.message).toBe('位置与顺序已保存。')
    wrapper.unmount()
  })

  it('右键新建子文件夹走行内草稿：空名不提交、提交带父级、Esc 取消移除草稿行', async () => {
    const { wrapper } = await mountView()
    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-create-folder-1')

    // 不再打开弹窗，直接在目标文件夹下出现草稿行并进入行内编辑。
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(true)
    expect(document.querySelector('[data-test="folder-name"]')).toBeNull()
    expect(wrapper.find('[data-test="folder-draft-title"]').exists()).toBe(true)

    const input = wrapper.get('[data-test="folder-draft-title"]')
    await input.setValue('   ')
    await input.trigger('keydown.enter')
    await flushPromises()
    expect(mocks.createFolder).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="folder-draft-title-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(true)

    const created: Folder = {
      ...at(folderFixtures, 0),
      id: 5,
      name: '子目录',
      parent_id: 1,
      position: 1,
    }
    mocks.createFolder.mockResolvedValueOnce(created)
    await input.setValue('  子目录  ')
    await input.trigger('keydown.enter')
    await flushPromises()
    expect(mocks.createFolder).toHaveBeenCalledWith({ name: '子目录', parent_id: 1 })
    expect(useSnackbarState().state.message).toBe('文件夹已创建。')
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="folder-select-5"]').exists()).toBe(true)

    await openFolderMenu(wrapper, 3)
    await clickDocument('folder-menu-create-folder-3')
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(true)
    await wrapper.get('[data-test="folder-draft-title"]').trigger('keydown.esc')
    await flushPromises()
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(false)
    expect(mocks.createFolder).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('删除选中文件夹后调整筛选与详情并刷新，接口失败时保留目标', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="folder-select-2"]').trigger('click')
    await flushPromises()
    // 单击文件夹名会同时切换折叠，重新展开后才能点到其内的笔记。
    await wrapper.get('[data-test="folder-toggle-2"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    mocks.removeFolder.mockResolvedValueOnce(undefined)
    await clickFolderAction(wrapper, 'folder-delete', 2)
    await clickDocument('folder-delete-confirm')
    expect(mocks.removeFolder).toHaveBeenCalledWith(2)
    expect(store.filters.folder).toBe(1)
    expect(store.activeNoteId).toBeNull()
    expect(useSnackbarState().state.message).toBe('文件夹已删除，原有内容已保留。')

    mocks.removeFolder.mockRejectedValueOnce(apiError('文件夹删除失败'))
    await clickFolderAction(wrapper, 'folder-delete', 1)
    await clickDocument('folder-delete-confirm')
    expect(useSnackbarState().state.message).toContain('文件夹删除失败')
    expect(store.folders.some((folder) => folder.id === 1)).toBe(true)
    wrapper.unmount()
  })

  it('笔记删除需确认，成功回到空态，失败保留当前内容', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    mocks.remove.mockRejectedValueOnce(apiError('删除失败'))
    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-delete-1')
    await clickDocument('note-delete-confirm')
    expect(useSnackbarState().state.message).toContain('删除失败')
    expect(wrapper.find('[data-test="note-source-editor-stub"]').exists()).toBe(true)

    mocks.remove.mockResolvedValueOnce(undefined)
    await clickDocument('note-delete-confirm')
    expect(mocks.remove).toHaveBeenCalledWith(1)
    expect(wrapper.text()).toContain('选择一篇笔记开始编辑')
    expect(useSnackbarState().state.message).toBe('笔记已删除。')
    wrapper.unmount()
  })

  it('复制副本沿用原文件夹与正文，按「标题 副本」新建并提示新标题', async () => {
    const { wrapper } = await mountView()
    const source = at(copyMarkdownNoteFixtures(), 0)
    mocks.create.mockResolvedValueOnce({ ...source, id: 9, title: `${source.title} 副本` })

    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-duplicate-1')

    expect(mocks.create).toHaveBeenCalledWith({
      title: `${source.title} 副本`,
      content_md: source.content_md,
      folder_id: source.folder_id,
    })
    expect(useSnackbarState().state.message).toBe(`已创建副本“${source.title} 副本”。`)
    wrapper.unmount()
  })

  it('笔记导出触发单文件下载，文件夹导出按内容数量提示或提示空目录', async () => {
    const { wrapper } = await mountView()
    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-export-1')
    expect(exportMocks.exportNoteMarkdown).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }))
    expect(useSnackbarState().state.message).toBe('已导出 项目决策记录.md。')

    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-export-1')
    expect(exportMocks.exportFolderZip).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      expect.any(Array),
      expect.any(Array),
    )
    expect(useSnackbarState().state.message).toBe('已导出 2 篇文档到 工作.zip。')

    exportMocks.exportFolderZip.mockReturnValueOnce({ fileName: '工作.zip', count: 0 })
    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-export-1')
    expect(useSnackbarState().state.message).toBe('该文件夹下没有可导出的文档。')
    wrapper.unmount()
  })

  it('共享入口、样式管理跳转与失效目标安全处理', async () => {
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="browser-view-shared"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('notes-shared')
    })
    await router.push('/notes')
    await flushPromises()

    // 无效目标不会打开样式对话框。
    const tree = wrapper.findComponent(NotesTreeLevel)
    tree.vm.$emit('style-folder', { ...at(folderFixtures, 0), id: 999 })
    await flushPromises()
    expect(wrapper.findComponent(StylePickerDialog).props('modelValue')).toBe(false)
    tree.vm.$emit('style-note', { ...at(copyMarkdownNoteFixtures(), 0), id: 999 })
    await flushPromises()
    expect(wrapper.findComponent(StylePickerDialog).props('modelValue')).toBe(false)

    // 从对话框进入样式设计页并忽略无关的打开态更新。
    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-style-1')
    await flushPromises()
    wrapper.findComponent(StylePickerDialog).vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(wrapper.findComponent(StylePickerDialog).props('modelValue')).toBe(true)
    await clickDocument('style-picker-manage')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes/styles')
    })

    // 未打开笔记时应用文件夹样式不触发详情刷新；打开后刷新失败提示回滚。
    await router.push('/notes')
    await flushPromises()
    const getCalls = mocks.get.mock.calls.length
    await clickFolderAction(wrapper, 'folder-style', 1)
    await flushPromises()
    document.querySelector<HTMLInputElement>('[data-test="style-picker-check-11"]')?.click()
    await flushPromises()
    mocks.updateFolder.mockResolvedValueOnce({ ...at(folderFixtures, 0), style_ids: [11] })
    await clickDocument('style-picker-apply')
    await flushPromises()
    expect(mocks.get.mock.calls.length).toBe(getCalls)

    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await clickFolderAction(wrapper, 'folder-style', 1)
    await flushPromises()
    document.querySelector<HTMLInputElement>('[data-test="style-picker-check-11"]')?.click()
    document.querySelector<HTMLInputElement>('[data-test="style-picker-check-12"]')?.click()
    await flushPromises()
    mocks.updateFolder.mockResolvedValueOnce({ ...at(folderFixtures, 0), style_ids: [12] })
    mocks.get.mockRejectedValueOnce(apiError('刷新失败'))
    await clickDocument('style-picker-apply')
    await vi.waitFor(() => {
      expect(useSnackbarState().state.message).toContain('刷新失败')
    })
    wrapper.unmount()
  })

  it('样式对话框支持任意目标笔记，应用非当前笔记不刷新当前详情', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(store.activeNoteId).toBe(1)
    const detailRequests = mocks.get.mock.calls.length

    await openNoteMenu(wrapper, 2)
    await clickDocument('note-menu-style-2')
    await flushPromises()
    document.querySelector<HTMLInputElement>('[data-test="style-picker-check-11"]')?.click()
    await flushPromises()
    mocks.update.mockResolvedValueOnce({
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 1)),
      style_ids: [11],
    })
    await clickDocument('style-picker-apply')
    await flushPromises()

    expect(mocks.update).toHaveBeenCalledWith(2, { style_ids: [11] })
    expect(mocks.get.mock.calls.length).toBe(detailRequests)
    expect(store.activeNoteId).toBe(1)
    wrapper.unmount()
  })

  it('拖拽移动当前笔记后同步位置与保存基线，同时保留正文未保存状态', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(wrapper, '尚未保存的正文')
    const moved = { ...at(copyMarkdownNoteFixtures(), 0), folder_id: null, position: 1 }
    const request = deferred<Note[]>()
    mocks.moveNote.mockReturnValueOnce(request.promise)
    wrapper.findComponent(NotesTreeLevel).vm.$emit('move', {
      type: 'note',
      id: 1,
      parentId: null,
      orderedIds: [3, 1],
    })
    wrapper.findComponent(NotesTreeLevel).vm.$emit('move', {
      type: 'note',
      id: 1,
      parentId: null,
      orderedIds: [3, 1],
    })
    request.resolve([{ ...at(copyMarkdownNoteFixtures(), 2), position: 0 }, moved])
    await flushPromises()

    expect(mocks.moveNote).toHaveBeenCalledTimes(1)
    expect(mocks.moveNote).toHaveBeenCalledWith(1, {
      folder_id: null,
      ordered_ids: [3, 1],
    })
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe('尚未保存的正文')
    expect(wrapper.get('[data-test="note-saved-indicator"]').attributes('title')).toBe(
      '有未保存修改',
    )
    expect(useSnackbarState().state.message).toBe('位置与顺序已保存。')
    wrapper.unmount()
  })

  it('文件夹拖拽调用同级排序，防环与接口失败均显示回滚提示', async () => {
    const { wrapper } = await mountView()
    wrapper.findComponent(NotesTreeLevel).vm.$emit('move', {
      type: 'folder',
      id: 1,
      parentId: 2,
      orderedIds: [1],
    })
    await flushPromises()
    expect(mocks.moveFolder).not.toHaveBeenCalled()
    expect(useSnackbarState().state.message).toContain('不能将文件夹移动到自身')

    const moved = { ...at(folderFixtures, 2), parent_id: 1, position: 1 }
    mocks.moveFolder.mockResolvedValueOnce([moved])
    wrapper.findComponent(NotesTreeLevel).vm.$emit('move', {
      type: 'folder',
      id: 3,
      parentId: 1,
      orderedIds: [2, 3],
    })
    await flushPromises()
    expect(mocks.moveFolder).toHaveBeenCalledWith(3, {
      parent_id: 1,
      ordered_ids: [2, 3],
    })

    mocks.moveNote.mockRejectedValueOnce(apiError('拖拽保存失败'))
    wrapper.findComponent(NotesTreeLevel).vm.$emit('move', {
      type: 'note',
      id: 3,
      parentId: 1,
      orderedIds: [2, 3],
    })
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('拖拽保存失败')
    wrapper.unmount()
  })

  it('真空态提供新建入口，点击后隐藏占位并把草稿行直接放在根级列表顶部', async () => {
    mocks.listPage.mockResolvedValue(notePage([]))
    mocks.listFolders.mockResolvedValue([])
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('还没有笔记')
    await wrapper.find('.notes-browser .app-empty-state .v-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="note-draft-title"]').exists()).toBe(true)
    expect(wrapper.find('.notes-browser .app-empty-state').exists()).toBe(false)
    expect(wrapper.find('.notes-tree-level-root').exists()).toBe(false)
    const draftRow = wrapper.get('[data-test="note-draft-row"]')
    expect(draftRow.element.previousElementSibling?.getAttribute('data-test')).toBe('folder-all')
    wrapper.unmount()
  })

  it('真空态新建文件夹同样隐藏占位，草稿行紧接根级列表入口', async () => {
    mocks.listPage.mockResolvedValue(notePage([]))
    mocks.listFolders.mockResolvedValue([])
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="folder-create"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.notes-browser .app-empty-state').exists()).toBe(false)
    const draftRow = wrapper.get('[data-test="folder-draft-row"]')
    expect(draftRow.element.previousElementSibling?.getAttribute('data-test')).toBe('folder-all')
    wrapper.unmount()
  })

  it('筛选无结果时展示筛选空态占位并支持清除入口', async () => {
    mocks.listPage.mockResolvedValue(notePage([]))
    mocks.listFolders.mockResolvedValue([])
    const { wrapper } = await mountView()
    await fillField(wrapper, 'notes-search', '无结果')
    await flushPromises()
    expect(wrapper.text()).toContain('没有匹配的笔记')
    const clear = wrapper
      .findAll('button')
      .find((button) => button.text() === '清除筛选' && button.element.closest('.app-empty-state'))
    await clear?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('还没有笔记')
    wrapper.unmount()
  })

  it('深链 note 参数打开对应笔记，重复参数取首个，非法与不存在的主键不动作', async () => {
    const opened = await mountView('/notes?note=2&note=3')
    expect(mocks.get).toHaveBeenCalledWith(2)
    expect(opened.wrapper.get('[data-test="note-breadcrumb"]').text()).toContain('工作')
    expect(opened.wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 1).content_md,
    )
    opened.wrapper.unmount()

    // 非数字主键：直接忽略，保持空态。
    mocks.get.mockClear()
    const invalid = await mountView('/notes?note=abc')
    expect(mocks.get).not.toHaveBeenCalled()
    expect(invalid.wrapper.text()).toContain('选择一篇笔记开始编辑')
    invalid.wrapper.unmount()

    // 非正整数主键：同样忽略。
    mocks.get.mockClear()
    const zero = await mountView('/notes?note=0')
    expect(mocks.get).not.toHaveBeenCalled()
    expect(zero.wrapper.text()).toContain('选择一篇笔记开始编辑')
    zero.wrapper.unmount()

    // 列表里不存在的主键：不请求详情，也不改动当前状态。
    mocks.get.mockClear()
    const missing = await mountView('/notes?note=999')
    expect(mocks.get).not.toHaveBeenCalled()
    expect(missing.wrapper.text()).toContain('选择一篇笔记开始编辑')
    missing.wrapper.unmount()
  })

  it('已在笔记页时深链参数变化会切换到新笔记，且不清除 URL 参数', async () => {
    const { wrapper, router } = await mountView('/notes?note=1')
    expect(saveStatus(wrapper)).toContain('已保存')
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 0).content_md,
    )

    await router.push('/notes?note=2')
    await flushPromises()
    expect(mocks.get).toHaveBeenLastCalledWith(2)
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 1).content_md,
    )
    expect(router.currentRoute.value.query['note']).toBe('2')
    wrapper.unmount()
  })

  it('预览接收标题索引，互链点击经 replace 更新深链并打开目标笔记', async () => {
    // 笔记 2 正文引用笔记 1（项目决策记录），构造唯一标题的互链。
    const notes = copyMarkdownNoteFixtures()
    notes[1] = { ...at(notes, 1), content_md: '参考 [[项目决策记录]]。' }
    mocks.listPage.mockResolvedValueOnce(notes)
    const { wrapper, router, store } = await mountView()
    await wrapper.get('[data-test="note-select-2"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()

    // 预览拿到 store 的标题索引，能解析「项目决策记录」到笔记 1。
    const noteIndex = wrapper.findComponent(NotePreview).props('noteIndex') as Map<string, number[]>
    expect(noteIndex.get('项目决策记录')).toEqual([1])
    expect(store.titleIndex).toBe(noteIndex)

    // 点击互链不整页跳转，而是 replace 深链，由 watch 选中目标笔记。
    wrapper.findComponent(NotePreview).vm.$emit('open-note', 1)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query['note']).toBe('1')
      expect(mocks.get).toHaveBeenLastCalledWith(1)
    })
    wrapper.unmount()
  })

  it('预览接收共享索引，跨用户引用跳转共享详情或按作者标题筛选', async () => {
    mocks.getSharedIndex.mockResolvedValueOnce([
      { id: 7, username: 'alice', title: '公开' },
      { id: 8, username: 'alice', title: '公开' },
      { id: 9, username: 'bob', title: '唯一' },
    ])
    const { wrapper, router, store } = await mountView()
    expect(mocks.getSharedIndex).toHaveBeenCalled()
    useAuthStore().me = { id: 2, username: 'bob' }
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()

    const preview = wrapper.findComponent(NotePreview)
    expect(preview.props('currentUsername')).toBe('bob')
    expect(preview.props('selfIndex')).toBe(store.titleIndex)
    const sharedIndex = preview.props('sharedIndex') as Map<string, readonly number[]>
    expect(sharedIndex.get('alice\u0000公开')).toEqual([7, 8])
    expect(store.sharedIndex).toBe(sharedIndex)

    preview.vm.$emit('open-shared-note', 9)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('notes-shared-detail')
      expect(router.currentRoute.value.params['id']).toBe('9')
    })

    preview.vm.$emit('open-shared-search', 'alice', '公开')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('notes-shared')
      expect(router.currentRoute.value.query).toMatchObject({ author: 'alice', title: '公开' })
    })
    wrapper.unmount()
  })

  it('工具栏插入笔记链接按钮打开对话框，并复用选区插入与焦点归还', async () => {
    const notes = copyMarkdownNoteFixtures()
    mocks.listPage.mockResolvedValueOnce(notes)
    mocks.get.mockResolvedValueOnce(toNoteDetail(at(notes, 0)))
    noteSourceEditorGetSelection.mockReturnValue({ from: 0, to: 0 })
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    const button = wrapper.get('[data-test="note-toolbar-insert-note-link"]')
    expect(button.attributes('aria-label')).toBe('插入笔记链接')
    expect(button.attributes('title')).toBe('插入笔记链接')
    expect(button.attributes('aria-keyshortcuts')).toBeUndefined()
    expect(button.find('.mdi-link-variant-plus').exists()).toBe(true)
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(InsertNoteLinkDialog).props('modelValue')).toBe(true)
    expect(document.querySelector('[data-test="insert-link-dialog"]')).not.toBeNull()

    document
      .querySelector('[data-test="insert-link-item-own-1"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(document.querySelector('[data-test="insert-link-preview-text"]')?.textContent).toBe(
      '[[工作/项目/项目决策记录]]',
    )
    document.querySelector<HTMLButtonElement>('[data-test="insert-link-submit"]')?.click()
    await flushPromises()

    const inserted = '[[工作/项目/项目决策记录]]'
    expect(noteSourceEditorApplyEdit).toHaveBeenCalledWith({
      from: 0,
      to: 0,
      insert: inserted,
      selection: { anchor: inserted.length, head: inserted.length },
    })
    expect(noteSourceEditorFocus).toHaveBeenCalled()
    expect(wrapper.findComponent(InsertNoteLinkDialog).props('modelValue')).toBe(false)
    wrapper.unmount()
  })

  it('带锚点的互链与歧义选择保留 anchor 并滚动到首个匹配标题', async () => {
    const { wrapper, router } = await mountView('/notes?note=1')
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    const previewElement = document.createElement('div')
    previewElement.dataset['test'] = 'note-preview'
    const otherHeading = document.createElement('h3')
    otherHeading.textContent = '其它'
    const targetHeading = document.createElement('h2')
    targetHeading.textContent = '小节'
    previewElement.append(otherHeading, targetHeading)
    document.body.append(previewElement)
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    })

    wrapper.findComponent(NotePreview).vm.$emit('open-note', 1, '小节')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query).toMatchObject({ note: '1', anchor: '小节' })
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    })

    wrapper.findComponent(NotePreview).vm.$emit('ambiguous-title', '项目决策记录', [1, 3], '小节')
    await flushPromises()
    await clickDocument('ambiguous-select-3')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query).toMatchObject({ note: '3', anchor: '小节' })
      expect(mocks.get).toHaveBeenLastCalledWith(3)
    })
    wrapper.unmount()
  })

  it('带块引用的互链切换到预览、滚动高亮目标块，歧义选择保留 block', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList)
    const { wrapper, router } = await mountView('/notes?note=1')
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    const previewElement = document.createElement('div')
    previewElement.dataset['test'] = 'note-preview'
    const paragraph = document.createElement('p')
    paragraph.textContent = '目标段落'
    const marker = document.createElement('span')
    marker.className = 'note-block-marker'
    marker.dataset['noteBlockId'] = 'blk'
    paragraph.append(marker)
    const announce = document.createElement('span')
    announce.dataset['test'] = 'note-block-announce'
    previewElement.append(paragraph, announce)
    document.body.append(previewElement)
    const scrollIntoView = vi.fn()
    Object.defineProperty(paragraph, 'scrollIntoView', { value: scrollIntoView })

    wrapper.findComponent(NotePreview).vm.$emit('open-note', 1, undefined, 'blk')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query).toMatchObject({ note: '1', block: 'blk' })
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
      expect(paragraph.classList.contains('note-block-highlight')).toBe(true)
      expect(announce.textContent).toBe('已定位到块')
    })

    wrapper
      .findComponent(NotePreview)
      .vm.$emit('ambiguous-title', '项目决策记录', [1, 3], undefined, 'blk')
    await flushPromises()
    await clickDocument('ambiguous-select-3')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query).toMatchObject({ note: '3', block: 'blk' })
      expect(mocks.get).toHaveBeenLastCalledWith(3)
    })
    wrapper.unmount()
  })

  it('歧义标题弹出选择器，点选候选用 replace 跳转', async () => {
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()

    wrapper.findComponent(NotePreview).vm.$emit('ambiguous-title', '项目决策记录', [1, 3])
    await flushPromises()
    expect(document.querySelector('[data-test="ambiguous-select-1"]')).not.toBeNull()
    expect(document.querySelector('[data-test="ambiguous-select-3"]')).not.toBeNull()
    expect(wrapper.text()).toContain('项目决策记录')

    // 点击遮罩/ESC 关闭：v-dialog 自身 emit update:modelValue，清空候选。
    const openDialog = wrapper.findAllComponents(VDialog).find((item) => item.props('modelValue'))
    openDialog?.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(document.querySelector('[data-test="ambiguous-select-1"]')).toBeNull()

    // 重新打开并点选候选跳转。
    wrapper.findComponent(NotePreview).vm.$emit('ambiguous-title', '项目决策记录', [1, 3])
    await flushPromises()
    await clickDocument('ambiguous-select-3')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query['note']).toBe('3')
      expect(mocks.get).toHaveBeenLastCalledWith(3)
    })
    wrapper.unmount()
  })

  it('反向链接入口仅在存在时显示，计数准确并可点击跳转', async () => {
    // 默认夹具正文没有互链：入口不渲染。
    const plain = await mountView()
    await plain.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(plain.wrapper.find('[data-test="note-backlinks"]').exists()).toBe(false)
    plain.wrapper.unmount()

    // 笔记 2 引用笔记 1：打开笔记 1 后显示「反向链接 1」。
    const notes = copyMarkdownNoteFixtures()
    notes[1] = { ...at(notes, 1), content_md: '参考 [[项目决策记录]]。' }
    mocks.listPage.mockResolvedValueOnce(notes)
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    const entry = wrapper.get('[data-test="note-backlinks"]')
    expect(entry.text()).toContain('反向链接 1')
    expect(entry.find('.mdi-link-variant').exists()).toBe(true)

    // 关闭按钮收起对话框。
    await entry.trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="backlink-select-2"]')?.textContent).toContain(
      '会议清单',
    )
    await clickDocument('backlinks-close')
    expect(wrapper.findAllComponents(VDialog).some((item) => item.props('modelValue'))).toBe(false)

    // 点击遮罩/ESC 关闭：v-dialog 自身 emit update:modelValue。
    await entry.trigger('click')
    await flushPromises()
    const openDialog = wrapper.findAllComponents(VDialog).find((item) => item.props('modelValue'))
    openDialog?.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(wrapper.findAllComponents(VDialog).some((item) => item.props('modelValue'))).toBe(false)

    // 对话框内容 teleport 到 body，从 document 查找列表项并点击跳转。
    await entry.trigger('click')
    await flushPromises()
    const item = document.querySelector('[data-test="backlink-select-2"]')
    if (!(item instanceof HTMLElement)) {
      throw new Error('找不到反向链接列表项')
    }
    item.click()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query['note']).toBe('2')
      expect(mocks.get).toHaveBeenLastCalledWith(2)
    })
    wrapper.unmount()
  })

  it('文档头图谱入口按当前笔记跳转图谱页', async () => {
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    const entry = wrapper.get('[data-test="note-graph-open"]')
    expect(entry.attributes('aria-label')).toBe('打开关系图谱')
    expect(entry.find('.mdi-graph-outline').exists()).toBe(true)

    await entry.trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes/graph')
      expect(router.currentRoute.value.query['note']).toBe('1')
    })
    wrapper.unmount()
  })

  it('新建态隐藏图谱入口，空态提供次级图谱入口', async () => {
    const { wrapper } = await mountView()

    // 新建态没有当前笔记，文档头不渲染图谱入口。
    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="note-graph-open"]').exists()).toBe(false)
    wrapper.unmount()

    // 未打开笔记时（空态）桌面端提供次级图谱入口，点击进入全部笔记图谱。
    const empty = await mountView()
    expect(empty.wrapper.find('[data-test="note-graph-empty"]').exists()).toBe(true)
    await empty.wrapper.get('[data-test="note-graph-empty"]').trigger('click')
    await vi.waitFor(() => {
      expect(empty.router.currentRoute.value.path).toBe('/notes/graph')
      expect(empty.router.currentRoute.value.query['note']).toBeUndefined()
    })
    empty.wrapper.unmount()
  })

  it('侧栏右键菜单可直接打开目标笔记的反向链接与图谱', async () => {
    const notes = copyMarkdownNoteFixtures()
    notes[1] = { ...at(notes, 1), content_md: '参考 [[项目决策记录]]。' }
    mocks.listPage.mockResolvedValueOnce(notes)
    const { wrapper, router, store } = await mountView()

    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-backlinks-1')
    expect(document.querySelector('[data-test="backlink-select-2"]')?.textContent).toContain(
      '会议清单',
    )
    // 仅查看反向链接，不切换当前笔记与草稿。
    expect(store.activeNoteId).toBeNull()
    await clickDocument('backlinks-close')

    await openNoteMenu(wrapper, 2)
    await clickDocument('note-menu-graph-2')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes/graph')
      expect(router.currentRoute.value.query['note']).toBe('2')
    })
    wrapper.unmount()
  })

  it('向源码编辑器传递当前笔记的去重标题列表与标题正文表', async () => {
    const notes = copyMarkdownNoteFixtures()
    notes[1] = { ...at(notes, 1), title: at(notes, 0).title }
    notes[2] = { ...at(notes, 2), title: '   ' }
    mocks.listPage.mockResolvedValueOnce(notes)
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    const editor = wrapper.findComponent(NoteSourceEditor)
    expect(editor.props('noteTitles')).toEqual([...new Set(notes.map((note) => note.title.trim()))])
    // 同名标题只登记首篇正文，空白标题不入表。
    const contents = editor.props('noteContents') as ReadonlyMap<string, string>
    expect([...contents.entries()]).toEqual([[at(notes, 0).title.trim(), at(notes, 0).content_md]])
    wrapper.unmount()
  })

  it('新建草稿预览使用空插件与自引用键，编辑器缺失时插入链接回退选区', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('.notes-editor-panel .app-empty-state .v-btn').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    const preview = wrapper.findComponent(NotePreview)
    expect(preview.props('pluginKeys')).toEqual([])

    const vm = wrapper.vm as unknown as {
      activeSourceKey: string
      openInsertNoteLink: () => void
    }
    expect(vm.activeSourceKey).toBe('')
    vm.openInsertNoteLink()
    await flushPromises()
    const dialog = wrapper.findComponent(InsertNoteLinkDialog)
    expect(dialog.props('modelValue')).toBe(true)
    dialog.vm.$emit('update:modelValue', true)
    await flushPromises()
    dialog.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(false)
    wrapper.unmount()
  })

  it('无草稿与新建态忽略侧栏移动重命名，激活笔记重命名同步基线', async () => {
    const { wrapper } = await mountView()
    const browser = wrapper.findComponent(NotesBrowser)
    const note = at(copyMarkdownNoteFixtures(), 0)
    const other = at(copyMarkdownNoteFixtures(), 1)
    const vm = wrapper.vm as unknown as {
      advanceBaseline: (patch: Record<string, unknown>) => void
      backlinks: unknown[]
      draftTitle: string
      openBacklinks: (id: number | null) => void
      renameTargetFromFocus: () => unknown
    }
    expect(vm.backlinks).toEqual([])
    vm.advanceBaseline({ title: '忽略' })
    browser.vm.$emit('note-moved', note)
    browser.vm.$emit('note-renamed', note)
    browser.vm.$emit('draft-title-committed', '不应该创建')
    await flushPromises()
    expect(mocks.create).not.toHaveBeenCalled()

    const activeSpy = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null)
    expect(vm.renameTargetFromFocus()).toBeNull()
    activeSpy.mockRestore()

    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await flushPromises()
    browser.vm.$emit('note-moved', note)
    browser.vm.$emit('note-renamed', note)
    await flushPromises()

    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    browser.vm.$emit('note-moved', other)
    browser.vm.$emit('note-renamed', other)
    await flushPromises()
    expect(vm.draftTitle).toBe(note.title)

    browser.vm.$emit('note-renamed', { ...note, title: '侧栏改名' })
    await flushPromises()
    expect(vm.draftTitle).toBe('侧栏改名')
    browser.vm.$emit('update:draft-title', '外部标题')
    await flushPromises()
    expect(vm.draftTitle).toBe('外部标题')

    vm.openBacklinks(null)
    await flushPromises()
    expect(vm.backlinks).toEqual([])
    wrapper.unmount()
  })

  it('保存校验空标题、空主键与更新空结果时直接返回', async () => {
    const { wrapper, store } = await mountView()
    const browser = wrapper.findComponent(NotesBrowser)
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    browser.vm.$emit('update:draft-title', '   ')
    await dirtyEditor(wrapper, '草稿正文')
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(mocks.update).not.toHaveBeenCalled()

    browser.vm.$emit('update:draft-title', '有效标题')
    store.activeNoteId = null
    await flushPromises()
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(mocks.update).not.toHaveBeenCalled()

    store.activeNoteId = 1
    await flushPromises()
    const updateSpy = vi.spyOn(store, 'update').mockResolvedValueOnce(undefined)
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(updateSpy).toHaveBeenCalledOnce()
    expect(saveStatus(wrapper)).toContain('未保存')
    updateSpy.mockRestore()
    wrapper.unmount()
  })

  it('新建返回空结果或失败时保留草稿，样式保存失败回滚提示', async () => {
    const styleMount = await mountView()
    await styleMount.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await openNoteMenu(styleMount.wrapper, 1)
    await clickDocument('note-menu-style-1')
    await flushPromises()
    document.querySelector<HTMLInputElement>('[data-test="style-picker-check-11"]')?.click()
    await flushPromises()
    mocks.update.mockRejectedValueOnce(apiError('刷新失败'))
    await clickDocument('style-picker-apply')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('刷新失败')
    styleMount.wrapper.unmount()

    const undefinedMount = await mountView()
    await undefinedMount.wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await flushPromises()
    const createSpy = vi.spyOn(undefinedMount.store, 'create').mockResolvedValueOnce(undefined)
    await commitDraftTitle(undefinedMount.wrapper, '空结果标题')
    expect(createSpy).toHaveBeenCalledOnce()
    expect(undefinedMount.wrapper.find('[data-test="note-draft-row"]').exists()).toBe(true)
    createSpy.mockRestore()
    undefinedMount.wrapper.unmount()

    const failedMount = await mountView()
    await failedMount.wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await flushPromises()
    const rejectSpy = vi
      .spyOn(failedMount.store, 'create')
      .mockRejectedValueOnce(new Error('创建失败'))
    await commitDraftTitle(failedMount.wrapper, '失败标题')
    expect(useSnackbarState().state.message).toContain('创建失败')
    expect(failedMount.wrapper.find('[data-test="note-draft-row"]').exists()).toBe(true)
    rejectSpy.mockRestore()
    failedMount.wrapper.unmount()
  })

  it('删除目标为空与删除中重入被忽略，非激活删除保留草稿并处理确认弹窗取消', async () => {
    const { wrapper } = await mountView()
    const vm = wrapper.vm as unknown as {
      deleteNote: () => Promise<void>
      deleteFolder: () => Promise<void>
    }
    await vm.deleteNote()
    await vm.deleteFolder()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    const confirms = wrapper.findAllComponents(AppConfirmDialog)
    await openNoteMenu(wrapper, 2)
    await clickDocument('note-menu-delete-2')
    await flushPromises()
    confirms[0]?.vm.$emit('cancel')
    await flushPromises()
    await openNoteMenu(wrapper, 2)
    await clickDocument('note-menu-delete-2')
    await flushPromises()
    confirms[0]?.vm.$emit('update:modelValue', false)
    await flushPromises()

    mocks.remove.mockResolvedValueOnce(undefined)
    await openNoteMenu(wrapper, 2)
    await clickDocument('note-menu-delete-2')
    await clickDocument('note-delete-confirm')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 0).content_md,
    )
    expect(useSnackbarState().state.message).toBe('笔记已删除。')

    const removeRequest = deferred<undefined>()
    mocks.remove.mockReturnValueOnce(removeRequest.promise)
    await openNoteMenu(wrapper, 1)
    await clickDocument('note-menu-delete-1')
    await clickDocument('note-delete-confirm')
    await vm.deleteNote()
    expect(mocks.remove).toHaveBeenCalledTimes(2)
    removeRequest.resolve(undefined)
    await flushPromises()
    wrapper.unmount()
  })

  it('文件夹删除忽略空目标与删除中重入，并覆盖非选中目标的清理分支', async () => {
    const { wrapper, store } = await mountView()
    const vm = wrapper.vm as unknown as { deleteFolder: () => Promise<void> }
    await vm.deleteFolder()

    const confirms = wrapper.findAllComponents(AppConfirmDialog)
    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-delete-1')
    await flushPromises()
    confirms[1]?.vm.$emit('cancel')
    await flushPromises()
    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-delete-1')
    await flushPromises()
    confirms[1]?.vm.$emit('update:modelValue', false)
    await flushPromises()

    mocks.removeFolder.mockResolvedValueOnce(undefined)
    await openFolderMenu(wrapper, 3)
    await clickDocument('folder-menu-delete-3')
    await clickDocument('folder-delete-confirm')
    await flushPromises()
    expect(mocks.removeFolder).toHaveBeenCalledWith(3)
    expect(useSnackbarState().state.message).toBe('文件夹已删除，原有内容已保留。')

    const removeFolderSpy = vi.spyOn(store, 'removeFolder').mockResolvedValueOnce(false)
    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-delete-1')
    await clickDocument('folder-delete-confirm')
    await flushPromises()
    expect(removeFolderSpy).toHaveBeenCalledWith(1)
    expect(store.folders.some((folder) => folder.id === 1)).toBe(true)
    removeFolderSpy.mockRestore()

    const pending = deferred<boolean>()
    const pendingSpy = vi.spyOn(store, 'removeFolder').mockReturnValueOnce(pending.promise)
    await openFolderMenu(wrapper, 1)
    await clickDocument('folder-menu-delete-1')
    await clickDocument('folder-delete-confirm')
    await vm.deleteFolder()
    expect(pendingSpy).toHaveBeenCalledOnce()
    pending.resolve(false)
    await flushPromises()
    pendingSpy.mockRestore()
    wrapper.unmount()
  })

  it('深链 anchor 与 block 数组取首项并跳过缺失预览容器，空主键与路由监听安全退降', async () => {
    const deep = await mountView('/notes?note=1&anchor=小节&anchor=其它&block=blk&block=另外')
    expect(deep.wrapper.findComponent(NotePreview).exists()).toBe(true)
    deep.wrapper.unmount()

    const empty = await mountView('/notes')
    const vm = empty.wrapper.vm as unknown as { retryDetail: () => Promise<void> }
    await vm.retryDetail()
    await empty.router.replace({ query: { anchor: '小节' } })
    await flushPromises()
    empty.wrapper.unmount()

    const withBlock = await mountView('/notes?note=1&block=blk')
    await withBlock.router.replace({ query: { note: '1', block: '' } })
    await flushPromises()
    expect(withBlock.wrapper.findComponent(NotePreview).exists()).toBe(true)
    withBlock.wrapper.unmount()
  })

  it('详情重试失败与保留草稿时安全跳过应用', async () => {
    const failing = await mountView()
    mocks.get.mockRejectedValueOnce(apiError('读取失败'))
    await failing.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    mocks.get.mockRejectedValueOnce(apiError('再次失败'))
    const retry = failing.wrapper
      .findAll('button')
      .find((button) => button.text() === '重试' && button.element.closest('.notes-editor-panel'))
    await retry?.trigger('click')
    await flushPromises()
    expect(failing.wrapper.text()).toContain('再次失败')
    failing.wrapper.unmount()

    const preserved = await mountView()
    await preserved.wrapper.get('[data-test="note-create-browser"]').trigger('click')
    const created = {
      ...at(copyMarkdownNoteFixtures(), 0),
      id: 4,
      title: '保留草稿',
      content_md: '',
      content_text: '',
    }
    mocks.create.mockResolvedValueOnce(created)
    mocks.get.mockRejectedValueOnce(apiError('后台详情失败'))
    await commitDraftTitle(preserved.wrapper, '保留草稿')
    await flushPromises()
    await dirtyEditor(preserved.wrapper, '用户继续输入')
    mocks.get.mockResolvedValueOnce({ ...toNoteDetail(created), content_md: '服务端正文' })
    const retryDetailButton = preserved.wrapper
      .findAll('button')
      .find(
        (button) =>
          button.text() === '重试' && button.element.closest('.notes-editor-scroll') !== null,
      )
    await retryDetailButton?.trigger('click')
    await flushPromises()
    expect(preserved.wrapper.findComponent(NoteSourceEditor).props('content')).toBe('用户继续输入')
    preserved.wrapper.unmount()
  })

  it('详情重试成功且深链带块参数时切换到预览', async () => {
    mocks.get.mockRejectedValueOnce(apiError('初始详情失败'))
    const { wrapper } = await mountView('/notes?note=1&block=blk')
    await flushPromises()
    mocks.get.mockResolvedValueOnce(toNoteDetail(at(copyMarkdownNoteFixtures(), 0)))
    const retry = wrapper
      .findAll('button')
      .find((button) => button.text() === '重试' && button.element.closest('.notes-editor-panel'))
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NotePreview).exists()).toBe(true)
    wrapper.unmount()
  })

  it('预览跨用户互链携带锚点与块参数跳转共享详情', async () => {
    const { wrapper, router } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    wrapper.findComponent(NotePreview).vm.$emit('open-shared-note', 9, '小节', 'blk')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('notes-shared-detail')
      expect(router.currentRoute.value.query).toMatchObject({ anchor: '小节', block: 'blk' })
    })
    wrapper.unmount()
  })

  it('移动端浏览面板事件转发与关闭按钮可用', async () => {
    display.smAndDown = true
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="notes-browser-open"]').trigger('click')
    await flushPromises()
    const mobileBrowser = wrapper.findComponent(NotesBrowser)
    const note = at(copyMarkdownNoteFixtures(), 0)
    const folder = at(folderFixtures, 0)
    mobileBrowser.vm.$emit('backlinks-note', note)
    mobileBrowser.vm.$emit('delete-folder', folder)
    mobileBrowser.vm.$emit('delete-note', note)
    mobileBrowser.vm.$emit('style-folder', folder)
    mobileBrowser.vm.$emit('style-note', note)
    mobileBrowser.vm.$emit('update:draft-title', '移动端标题')
    await flushPromises()
    await clickDocument('notes-browser-close')
    expect((wrapper.vm as unknown as { browserOpen: boolean }).browserOpen).toBe(false)
    wrapper.unmount()
  })

  it('侧栏样式入口直达样式设计页，移动端先收起浏览面板再跳转', async () => {
    const desktop = await mountView()
    await desktop.wrapper
      .findComponent(NotesBrowser)
      .get('[data-test="browser-styles-entry"]')
      .trigger('click')
    await vi.waitFor(() => {
      expect(desktop.router.currentRoute.value.path).toBe('/notes/styles')
    })
    desktop.wrapper.unmount()

    display.smAndDown = true
    const mobile = await mountView()
    await mobile.wrapper.get('[data-test="notes-browser-open"]').trigger('click')
    await flushPromises()
    await mobile.wrapper
      .findComponent(NotesBrowser)
      .get('[data-test="browser-styles-entry"]')
      .trigger('click')
    await vi.waitFor(() => {
      expect(mobile.router.currentRoute.value.path).toBe('/notes/styles')
    })
    expect((mobile.wrapper.vm as unknown as { browserOpen: boolean }).browserOpen).toBe(false)
    mobile.wrapper.unmount()
  })

  it('移动端浏览面板 v-model 关闭与样式弹窗关闭按钮、update 处理', async () => {
    display.smAndDown = true
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="notes-browser-open"]').trigger('click')
    await flushPromises()
    const browserDialog = wrapper
      .findAllComponents(VDialog)
      .find((item) => item.props('modelValue') && item.props('fullscreen'))
    browserDialog?.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect((wrapper.vm as unknown as { browserOpen: boolean }).browserOpen).toBe(false)

    const folder = at(folderFixtures, 0)
    for (const mode of ['update', 'button'] as const) {
      await wrapper.get('[data-test="notes-browser-open"]').trigger('click')
      await flushPromises()
      wrapper.findComponent(NotesBrowser).vm.$emit('style-folder', folder)
      await flushPromises()
      expect(document.body.textContent).toContain('样式设置 · 文件夹“工作”')
      if (mode === 'update') {
        wrapper.findComponent(StylePickerDialog).vm.$emit('update:modelValue', false)
        await flushPromises()
      } else {
        await clickDocument('style-picker-close')
      }
      expect(wrapper.findComponent(StylePickerDialog).props('modelValue')).toBe(false)
    }

    const note = at(copyMarkdownNoteFixtures(), 0)
    for (const mode of ['update', 'button'] as const) {
      await wrapper.get('[data-test="notes-browser-open"]').trigger('click')
      await flushPromises()
      wrapper.findComponent(NotesBrowser).vm.$emit('style-note', note)
      await flushPromises()
      expect(document.body.textContent).toContain('样式设置 · 笔记“项目决策记录”')
      if (mode === 'update') {
        wrapper.findComponent(StylePickerDialog).vm.$emit('update:modelValue', false)
        await flushPromises()
      } else {
        await clickDocument('style-picker-close')
      }
      expect(wrapper.findComponent(StylePickerDialog).props('modelValue')).toBe(false)
    }
    wrapper.unmount()
  })

  it('移动端反向链接与歧义弹窗卡片圆角为 0，未知候选标题回退主键', async () => {
    display.smAndDown = true
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="notes-browser-open"]').trigger('click')
    await flushPromises()
    wrapper
      .findComponent(NotesBrowser)
      .vm.$emit('backlinks-note', at(copyMarkdownNoteFixtures(), 0))
    await flushPromises()
    await clickDocument('notes-browser-close')
    expect(document.body.querySelectorAll('.v-card.rounded-0').length).toBeGreaterThan(0)
    await clickDocument('backlinks-close')
    await flushPromises()

    const vm = wrapper.vm as unknown as {
      showAmbiguousCandidates: (title: string, candidates: number[]) => void
    }
    vm.showAmbiguousCandidates('歧义标题', [999])
    await flushPromises()
    expect(document.body.textContent).toContain('999')
    expect(document.body.querySelectorAll('.v-card.rounded-0').length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('自动保存冲突自动打开对话框，稍后处理可重开，保留我的版本用最新版本覆盖', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(wrapper, '冲突正文')
    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()

    expect(saveStatus(wrapper)).toContain('冲突')
    expect(wrapper.get('[data-test="note-save-status"]').attributes('data-state')).toBe('conflict')
    const dialog = wrapper.findComponent(NoteConflictDialog)
    expect(dialog.props('modelValue')).toBe(true)

    await clickDocument('note-conflict-dismiss')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(false)
    expect(saveStatus(wrapper)).toContain('冲突')

    await wrapper.get('[data-test="note-save-conflict-open"]').trigger('click')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(true)

    const detail = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      content_md: '冲突正文',
      version: 5,
    }
    mocks.update.mockResolvedValueOnce(detail)
    await clickDocument('note-conflict-keep-mine')
    await flushPromises()
    expect(mocks.update).toHaveBeenLastCalledWith(1, {
      content_md: '冲突正文',
      expected_version: 4,
    })
    expect(saveStatus(wrapper)).toContain('已保存')
    expect(dialog.props('modelValue')).toBe(false)
    expect(store.byId(1)?.version).toBe(5)
    expect(localDraftRaw('note:1')).toBeNull()
    wrapper.unmount()
  })

  it('保留我的版本失败、空结果与忙碌/空值保护均不影响冲突对话框状态', async () => {
    const { wrapper, store } = await mountView()
    const vm = wrapper.vm as unknown as {
      baseVersion: number | null
      leaveBusy: boolean
      resolveConflictKeepMine: () => Promise<void>
      resolveConflictLoadServer: () => Promise<void>
      cancelLeave: () => void
      discardLeave: () => Promise<void>
    }
    await vm.resolveConflictKeepMine()
    await vm.resolveConflictLoadServer()

    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    vm.baseVersion = null
    await vm.resolveConflictKeepMine()

    vm.baseVersion = 0
    await dirtyEditor(wrapper, '冲突正文')
    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()

    mocks.update.mockRejectedValueOnce(apiError('服务异常'))
    await clickDocument('note-conflict-keep-mine')
    await flushPromises()
    expect(document.querySelector('[data-test="note-conflict-error"]')?.textContent).toContain(
      '服务异常',
    )
    expect(wrapper.findComponent(NoteConflictDialog).props('modelValue')).toBe(true)

    const updateSpy = vi.spyOn(store, 'update').mockResolvedValueOnce(undefined)
    await clickDocument('note-conflict-keep-mine')
    await flushPromises()
    expect(document.querySelector('[data-test="note-conflict-error"]')?.textContent).toContain(
      '操作未生效，请重试。',
    )
    updateSpy.mockRestore()

    const pending = deferred<NoteDetail>()
    const busySpy = vi.spyOn(store, 'update').mockReturnValueOnce(pending.promise)
    const first = vm.resolveConflictKeepMine()
    await flushPromises()
    await vm.resolveConflictKeepMine()
    expect(busySpy).toHaveBeenCalledTimes(1)
    pending.resolve({ ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)), version: 5 })
    await first

    vm.leaveBusy = true
    vm.cancelLeave()
    await vm.discardLeave()
    vm.leaveBusy = false
    vm.cancelLeave()
    wrapper.unmount()
  })

  it('加载服务器版本支持成功回填、失败与空结果保护，并覆盖忙碌与空主键分支', async () => {
    const { wrapper, store } = await mountView()
    const vm = wrapper.vm as unknown as {
      baseVersion: number | null
      resolveConflictLoadServer: () => Promise<void>
    }
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(wrapper, '冲突正文')
    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()

    const pending = deferred<NoteDetail>()
    const fetchSpy = vi.spyOn(store, 'fetchDetail').mockReturnValueOnce(pending.promise)
    const first = vm.resolveConflictLoadServer()
    await flushPromises()
    await vm.resolveConflictLoadServer()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    pending.reject(apiError('详情失败'))
    await first
    expect(document.querySelector('[data-test="note-conflict-error"]')?.textContent).toContain(
      '详情失败',
    )

    fetchSpy.mockResolvedValueOnce(undefined)
    await clickDocument('note-conflict-load-server')
    await flushPromises()
    expect(wrapper.findComponent(NoteConflictDialog).props('modelValue')).toBe(true)

    const serverDetail = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      content_md: '服务器正文',
      version: 6,
    }
    fetchSpy.mockResolvedValueOnce(serverDetail)
    await clickDocument('note-conflict-load-server')
    await flushPromises()
    expect(vm.baseVersion).toBe(6)
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe('服务器正文')
    expect(saveStatus(wrapper)).toContain('已保存')
    expect(wrapper.findComponent(NoteConflictDialog).props('modelValue')).toBe(false)

    store.activeNoteId = null
    await vm.resolveConflictLoadServer()
    wrapper.unmount()
  })

  it('刷新恢复既有笔记草稿：恢复/丢弃两条路径与同正文、过期草稿清理', async () => {
    seedLocalDraft('note:1')
    const restored = await mountView()
    await restored.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const banner = restored.wrapper.get('[data-test="note-draft-recovery-banner"]')
    expect(banner.find('.note-draft-recovery-saved-at').text()).toContain('本地草稿保存于')
    expect(banner.find('.note-draft-recovery-stale').exists()).toBe(false)
    expect(banner.get('[data-test="note-draft-recovery-restore"]').text()).toContain('恢复正文')
    await clickDocument('note-draft-recovery-restore')
    await flushPromises()
    expect(restored.wrapper.findComponent(NoteSourceEditor).props('content')).toBe('本地未同步正文')
    expect(restored.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(false)
    expect(saveStatus(restored.wrapper)).toContain('未保存')
    restored.wrapper.unmount()
    localStorage.clear()

    seedLocalDraft('note:1')
    const discarded = await mountView()
    await discarded.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(discarded.wrapper.find('[data-test="note-draft-recovery-close"]').exists()).toBe(false)
    await clickDocument('note-draft-recovery-discard')
    await flushPromises()
    expect(discarded.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(false)
    expect(localDraftRaw('note:1')).toBeNull()
    expect(discarded.wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 0).content_md,
    )
    discarded.wrapper.unmount()
    localStorage.clear()

    const note = at(copyMarkdownNoteFixtures(), 0)
    seedLocalDraft('note:1', {
      title: note.title,
      content_md: note.content_md,
      folder_id: note.folder_id,
    })
    const same = await mountView()
    await same.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(same.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(false)
    expect(localDraftRaw('note:1')).toBeNull()
    same.wrapper.unmount()
    localStorage.clear()

    seedLocalDraft('note:1', { baseVersion: 5 })
    const stale = await mountView()
    await stale.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(stale.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(false)
    expect(localDraftRaw('note:1')).toBeNull()
    stale.wrapper.unmount()
    localStorage.clear()
  })

  it('新建草稿与冲突草稿可恢复，空恢复/丢弃调用安全返回', async () => {
    const empty = await mountView()
    const emptyVm = empty.wrapper.vm as unknown as {
      restoreRecoveryDraft: () => void
      dismissRecoveryDraft: () => Promise<void>
    }
    emptyVm.restoreRecoveryDraft()
    await emptyVm.dismissRecoveryDraft()
    empty.wrapper.unmount()

    seedLocalDraft('draft:new', {
      noteId: null,
      title: '新建草稿',
      content_md: '# 草稿正文',
      folder_id: 1,
      baseVersion: null,
    })
    const fresh = await mountView()
    await flushPromises()
    expect(fresh.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(true)
    await clickDocument('note-draft-recovery-restore')
    await flushPromises()
    expect(fresh.wrapper.findComponent(NoteSourceEditor).props('content')).toBe('# 草稿正文')
    const freshVm = fresh.wrapper.vm as unknown as { isCreating: boolean; draftTitle: string }
    expect(freshVm.isCreating).toBe(true)
    expect(freshVm.draftTitle).toBe('新建草稿')
    expect(saveStatus(fresh.wrapper)).toContain('未保存')
    fresh.wrapper.unmount()
    localStorage.clear()

    seedLocalDraft('note:1', { baseVersion: -1 })
    const conflict = await mountView()
    await conflict.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const staleBanner = conflict.wrapper.get('[data-test="note-draft-recovery-banner"]')
    expect(staleBanner.find('.note-draft-recovery-saved-at').exists()).toBe(true)
    expect(staleBanner.find('.note-draft-recovery-stale').text()).toContain('草稿基于旧版本')
    expect(staleBanner.get('[data-test="note-draft-recovery-restore"]').text()).toContain(
      '恢复并查看冲突',
    )
    await clickDocument('note-draft-recovery-restore')
    await flushPromises()
    expect(saveStatus(conflict.wrapper)).toContain('冲突')
    expect(conflict.wrapper.findComponent(NoteConflictDialog).props('modelValue')).toBe(true)
    expect(conflict.wrapper.findComponent(NoteSourceEditor).props('content')).toBe('本地未同步正文')
    conflict.wrapper.unmount()
    localStorage.clear()
  })

  it('自动保存成功后按草稿正文是否一致决定是否卸载恢复横幅', async () => {
    const note = at(copyMarkdownNoteFixtures(), 0)
    seedLocalDraft('note:1', {
      title: note.title,
      content_md: '本地未同步正文',
      folder_id: note.folder_id,
      baseVersion: 0,
    })
    const matched = await mountView()
    await matched.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(matched.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(true)
    await dirtyEditor(matched.wrapper, '本地未同步正文')
    mocks.update.mockResolvedValueOnce({
      ...toNoteDetail(note),
      content_md: '本地未同步正文',
      version: 1,
    })
    await matched.wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    expect(matched.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(false)
    matched.wrapper.unmount()
    localStorage.clear()

    seedLocalDraft('note:1', {
      title: note.title,
      content_md: '本地未同步正文',
      folder_id: note.folder_id,
      baseVersion: 0,
    })
    const differs = await mountView()
    await differs.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(differs.wrapper, '另一段正文')
    mocks.update.mockResolvedValueOnce({
      ...toNoteDetail(note),
      content_md: '另一段正文',
      version: 1,
    })
    await differs.wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    expect(differs.wrapper.find('[data-test="note-draft-recovery-banner"]').exists()).toBe(true)
    differs.wrapper.unmount()
    localStorage.clear()
  })

  it('路由离开确认支持干净放行、取消、放弃修改与保存成功', async () => {
    const cleanRoute = await mountRoutedView('/notes')
    await cleanRoute.router.push('/other')
    await flushPromises()
    expect(cleanRoute.router.currentRoute.value.path).toBe('/other')
    cleanRoute.wrapper.unmount()

    const cleanNote = await mountRoutedView('/notes')
    await cleanNote.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await cleanNote.router.push('/other')
    await flushPromises()
    expect(cleanNote.router.currentRoute.value.path).toBe('/other')
    cleanNote.wrapper.unmount()

    const cancel = await mountRoutedView('/notes')
    await cancel.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(cancel.view, '离开正文')
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    const cancelNav = cancel.router.push('/other')
    await flushPromises()
    expect(cancel.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    await clickDocument('note-leave-cancel')
    await cancelNav
    await flushPromises()
    expect(cancel.router.currentRoute.value.path).toBe('/notes')
    expect(cancel.view.findComponent(NoteSourceEditor).props('content')).toBe('离开正文')
    cancel.wrapper.unmount()

    const discard = await mountRoutedView('/notes')
    await discard.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(discard.view, '放弃正文')
    await flushPromises()
    expect(localDraftRaw('note:1')).not.toBeNull()
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    const discardNav = discard.router.push('/other')
    await flushPromises()
    await clickDocument('note-leave-discard')
    await discardNav
    await flushPromises()
    expect(discard.router.currentRoute.value.path).toBe('/other')
    expect(localDraftRaw('note:1')).toBeNull()
    discard.wrapper.unmount()

    const save = await mountRoutedView('/notes')
    await save.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(save.view, '保存离开')
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    const saveNav = save.router.push('/other')
    await flushPromises()
    expect(save.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    const savedDetail = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      content_md: '保存离开',
      version: 1,
    }
    mocks.update.mockResolvedValueOnce(savedDetail)
    await clickDocument('note-leave-save')
    await saveNav
    await flushPromises()
    expect(save.router.currentRoute.value.path).toBe('/other')
    expect(mocks.update).toHaveBeenLastCalledWith(1, {
      title: '项目决策记录',
      content_md: '保存离开',
      folder_id: 2,
      expected_version: 0,
    })
    expect(localDraftRaw('note:1')).toBeNull()
    save.wrapper.unmount()
  })

  it('路由离开保存失败保留弹窗并显示错误，冲突转入冲突对话框', async () => {
    const failed = await mountRoutedView('/notes')
    await failed.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(failed.view, '失败离开')
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    const failedNav = failed.router.push('/other')
    await flushPromises()
    expect(failed.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    mocks.update.mockRejectedValueOnce(apiError('再次保存失败'))
    await clickDocument('note-leave-save')
    await flushPromises()
    expect(failed.router.currentRoute.value.path).toBe('/notes')
    const leaveDialog = failed.view.findComponent(NoteLeaveDialog)
    expect(leaveDialog.props('modelValue')).toBe(true)
    expect(leaveDialog.props('errorMessage')).toContain('保存失败')
    await clickDocument('note-leave-cancel')
    await failedNav
    await flushPromises()
    expect(failed.router.currentRoute.value.path).toBe('/notes')
    failed.wrapper.unmount()
    localStorage.clear()

    const conflict = await mountRoutedView('/notes')
    await conflict.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(conflict.view, '冲突离开')
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    const conflictNav = conflict.router.push('/other')
    await flushPromises()
    expect(conflict.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await clickDocument('note-leave-save')
    await conflictNav
    await flushPromises()
    expect(conflict.router.currentRoute.value.path).toBe('/notes')
    expect(conflict.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(false)
    expect(conflict.view.findComponent(NoteConflictDialog).props('modelValue')).toBe(true)
    expect(saveStatus(conflict.view)).toContain('冲突')
    conflict.wrapper.unmount()
    localStorage.clear()
  })

  it('路由离开前等待在途保存：成功直接放行，失败与 409 分别转入离开框与冲突框', async () => {
    const saving = await mountRoutedView('/notes')
    await saving.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(saving.view, '在途保存')
    const savingRequest = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(savingRequest.promise)
    await saving.view.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    const savingNav = saving.router.push('/other')
    await flushPromises()
    expect(saving.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(false)
    savingRequest.resolve({
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      content_md: '在途保存',
      version: 1,
    })
    await savingNav
    await flushPromises()
    expect(saving.router.currentRoute.value.path).toBe('/other')
    expect(mocks.update).toHaveBeenCalledTimes(1)
    saving.wrapper.unmount()
    localStorage.clear()
    mocks.update.mockClear()

    const failing = await mountRoutedView('/notes')
    await failing.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(failing.view, '在途失败')
    const failingRequest = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(failingRequest.promise)
    await failing.view.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    const failingNav = failing.router.push('/other')
    await flushPromises()
    failingRequest.reject(apiError('断网'))
    await flushPromises()
    expect(failing.router.currentRoute.value.path).toBe('/notes')
    expect(failing.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    await clickDocument('note-leave-cancel')
    await failingNav
    await flushPromises()
    expect(failing.router.currentRoute.value.path).toBe('/notes')
    failing.wrapper.unmount()
    localStorage.clear()
    mocks.update.mockClear()

    const conflict = await mountRoutedView('/notes')
    await conflict.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(conflict.view, '在途冲突')
    const conflictRequest = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(conflictRequest.promise)
    await conflict.view.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    const conflictNav = conflict.router.push('/other')
    await flushPromises()
    conflictRequest.reject(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await flushPromises()
    await conflictNav
    await flushPromises()
    expect(conflict.router.currentRoute.value.path).toBe('/notes')
    expect(conflict.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(false)
    expect(conflict.view.findComponent(NoteConflictDialog).props('modelValue')).toBe(true)
    expect(saveStatus(conflict.view)).toContain('冲突')
    expect(mocks.update).toHaveBeenCalledTimes(1)
    conflict.wrapper.unmount()
    localStorage.clear()
  })

  it('离开弹窗打开时再次导航被拒绝，冲突态离站直接弹离开框且不重复请求', async () => {
    const pendingDialog = await mountRoutedView('/notes')
    await pendingDialog.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(pendingDialog.view, '重复导航')
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    const firstNav = pendingDialog.router.push('/other')
    await flushPromises()
    expect(pendingDialog.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    const secondNav = pendingDialog.router.push('/other?again=1')
    await flushPromises()
    expect(await secondNav).toBeInstanceOf(Error)
    expect(pendingDialog.router.currentRoute.value.path).toBe('/notes')
    expect(pendingDialog.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    await clickDocument('note-leave-cancel')
    expect(await firstNav).toBeInstanceOf(Error)
    await flushPromises()
    expect(pendingDialog.router.currentRoute.value.path).toBe('/notes')
    pendingDialog.wrapper.unmount()
    localStorage.clear()
    mocks.update.mockClear()

    const conflicted = await mountRoutedView('/notes')
    await conflicted.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(conflicted.view, '冲突离站')
    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await conflicted.view.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    expect(saveStatus(conflicted.view)).toContain('冲突')
    await clickDocument('note-conflict-dismiss')
    await flushPromises()
    const conflictedNav = conflicted.router.push('/other')
    await flushPromises()
    expect(conflicted.router.currentRoute.value.path).toBe('/notes')
    expect(conflicted.view.findComponent(NoteLeaveDialog).props('modelValue')).toBe(true)
    expect(conflicted.view.findComponent(NoteConflictDialog).props('modelValue')).toBe(false)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    await clickDocument('note-leave-cancel')
    await conflictedNav
    await flushPromises()
    expect(conflicted.router.currentRoute.value.path).toBe('/notes')
    conflicted.wrapper.unmount()
    localStorage.clear()
  })

  it('离开保存覆盖空标题、空主键、版本缺失、空结果、失败、忙碌与新建草稿分支', async () => {
    const direct = await mountRoutedView('/notes')
    const directVm = direct.view.vm as unknown as {
      baseVersion: number | null
      saveDraftForLeave: () => Promise<'saved' | 'conflict' | 'failed'>
      saveAndLeave: () => Promise<void>
    }
    await direct.view.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    direct.view.findComponent(NotesBrowser).vm.$emit('update:draft-title', '   ')
    await flushPromises()
    await expect(directVm.saveDraftForLeave()).resolves.toBe('failed')

    direct.view.findComponent(NotesBrowser).vm.$emit('update:draft-title', '项目决策记录')
    await flushPromises()
    direct.store.activeNoteId = null
    await expect(directVm.saveDraftForLeave()).resolves.toBe('failed')
    direct.store.activeNoteId = 1
    directVm.baseVersion = null
    await expect(directVm.saveDraftForLeave()).resolves.toBe('failed')
    directVm.baseVersion = 0

    const undefinedUpdate = vi.spyOn(direct.store, 'update').mockResolvedValueOnce(undefined)
    await expect(directVm.saveDraftForLeave()).resolves.toBe('failed')
    undefinedUpdate.mockRestore()
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    await expect(directVm.saveDraftForLeave()).resolves.toBe('failed')

    const pending = deferred<NoteDetail>()
    mocks.update.mockClear()
    mocks.update.mockReturnValueOnce(pending.promise)
    const first = directVm.saveAndLeave()
    const second = directVm.saveAndLeave()
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    pending.resolve({ ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)), version: 1 })
    await Promise.all([first, second])
    direct.wrapper.unmount()
    localStorage.clear()

    const creating = await mountView()
    await creating.wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await flushPromises()
    const creatingVm = creating.wrapper.vm as unknown as {
      discardLeave: () => Promise<void>
      saveDraftForLeave: () => Promise<'saved' | 'conflict' | 'failed'>
    }
    await expect(creatingVm.saveDraftForLeave()).resolves.toBe('failed')
    await creatingVm.discardLeave()
    creating.wrapper.findComponent(NotesBrowser).vm.$emit('update:draft-title', '新草稿')
    await flushPromises()
    mocks.create.mockResolvedValueOnce({
      ...at(copyMarkdownNoteFixtures(), 0),
      id: 4,
      title: '新草稿',
      content_md: '',
      content_text: '',
    })
    await expect(creatingVm.saveDraftForLeave()).resolves.toBe('saved')
    creating.wrapper.unmount()
  })

  it('beforeunload、pagehide 与 visibilitychange 按草稿与保存状态落盘并拦截离开', async () => {
    const { wrapper } = await mountView()
    const vm = wrapper.vm as unknown as { baseVersion: number | null }
    const initialBefore = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(initialBefore)
    expect(initialBefore.defaultPrevented).toBe(false)
    window.dispatchEvent(new Event('pagehide'))
    expect(mocks.updateKeepalive).not.toHaveBeenCalled()

    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const cleanBefore = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(cleanBefore)
    expect(cleanBefore.defaultPrevented).toBe(false)
    window.dispatchEvent(new Event('pagehide'))
    expect(mocks.updateKeepalive).not.toHaveBeenCalled()

    await dirtyEditor(wrapper, '页面隐藏正文')
    await flushPromises()
    expect(localDraftRaw('note:1')).not.toBeNull()
    const dirtyBefore = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyBefore)
    expect(dirtyBefore.defaultPrevented).toBe(true)
    window.dispatchEvent(new Event('pagehide'))
    expect(mocks.updateKeepalive).toHaveBeenCalledWith(1, {
      content_md: '页面隐藏正文',
      expected_version: 0,
    })

    mocks.updateKeepalive.mockClear()
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(mocks.updateKeepalive).not.toHaveBeenCalled()
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(mocks.updateKeepalive).toHaveBeenCalledTimes(1)

    mocks.updateKeepalive.mockClear()
    vm.baseVersion = null
    window.dispatchEvent(new Event('pagehide'))
    expect(mocks.updateKeepalive).not.toHaveBeenCalled()
    vm.baseVersion = 0

    mocks.update.mockReturnValueOnce(deferred<NoteDetail>().promise)
    await wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    expect(wrapper.get('[data-test="note-save-status"]').attributes('data-state')).toBe('saving')
    const autosaveSaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(autosaveSaving)
    expect(autosaveSaving.defaultPrevented).toBe(false)
    wrapper.unmount()
    localStorage.clear()

    const conflict = await mountView()
    await conflict.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(conflict.wrapper, '冲突页面隐藏')
    mocks.update.mockRejectedValueOnce(
      new ApiError('conflict', 'apiErrors.conflict', '数据已发生变化，请刷新后重试。', 409, 4),
    )
    await conflict.wrapper.get('.notes-editor-body').trigger('focusout')
    await flushPromises()
    mocks.updateKeepalive.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    expect(mocks.updateKeepalive).not.toHaveBeenCalled()
    conflict.wrapper.unmount()
    localStorage.clear()

    const creating = await mountView()
    await creating.wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await flushPromises()
    await dirtyEditor(creating.wrapper, '新建页面隐藏')
    mocks.updateKeepalive.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    expect(mocks.updateKeepalive).not.toHaveBeenCalled()
    expect(localDraftRaw('draft:new')).not.toBeNull()
    creating.wrapper.unmount()
    localStorage.clear()

    const manual = await mountView()
    await manual.wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await dirtyEditor(manual.wrapper, '手动保存中')
    const manualPending = deferred<NoteDetail>()
    mocks.update.mockReturnValueOnce(manualPending.promise)
    await manual.wrapper.get('[data-test="note-save"]').trigger('click')
    const manualSaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(manualSaving)
    expect(manualSaving.defaultPrevented).toBe(false)
    manualPending.resolve({ ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)), version: 1 })
    await flushPromises()
    manual.wrapper.unmount()
  })

  it('目录在预览与分屏可用：筛选跳转、快捷键开关、外部点击与切回编辑关闭', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    wrapper.findComponent(NoteSourceEditor).vm.$emit('update:content', '# 总览\n\n## 小节\n## 小节')
    await flushPromises()

    // edit 模式：按钮禁用、快捷键不动作。
    const editToggle = wrapper.get('[data-test="note-toc-toggle"]')
    expect(editToggle.attributes('disabled')).toBeDefined()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, altKey: true }))
    await flushPromises()
    expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()

    // 预览模式：按钮可用，展开目录并点击标题按同名序号滚动。
    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="note-toc-toggle"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-test="note-toc-toggle"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="note-toc-panel"]')).not.toBeNull()
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-test="note-toc-item"]'),
    )
    expect(items.map((item) => item.textContent.trim())).toEqual(['总览', '小节', '小节'])
    // 尚无预览容器时点击目录项安全跳过滚动。
    items[0]?.click()
    await nextTick()

    const previewElement = document.createElement('div')
    previewElement.dataset['test'] = 'note-preview'
    const firstHeading = document.createElement('h2')
    firstHeading.textContent = '小节'
    const secondHeading = document.createElement('h2')
    secondHeading.textContent = '小节'
    previewElement.append(firstHeading, secondHeading)
    document.body.append(previewElement)
    const scrollIntoView = vi.fn()
    Object.defineProperty(firstHeading, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    Object.defineProperty(secondHeading, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    items[1]?.click()
    await nextTick()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(items[1]?.getAttribute('aria-current')).toBe('true')
    items[2]?.click()
    await nextTick()
    expect(scrollIntoView).toHaveBeenCalledTimes(2)
    await flushPromises()

    // 再点按钮收起后，快捷键打开并聚焦筛选框。
    await wrapper.get('[data-test="note-toc-toggle"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, altKey: true }))
    await flushPromises()
    await nextTick()
    expect(document.querySelector('[data-test="note-toc-panel"]')).not.toBeNull()
    expect(document.activeElement?.id).toBe('notes-toc-filter')

    // ESC 关闭并把焦点还给目录按钮。
    document
      .querySelector<HTMLElement>('[data-test="note-toc-item"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    await nextTick()
    expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()
    expect(document.activeElement).toBe(wrapper.get('[data-test="note-toc-toggle"]').element)

    // 快捷键再次切换关闭。
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, altKey: true }))
    await flushPromises()
    await nextTick()
    expect(document.querySelector('[data-test="note-toc-panel"]')).not.toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, altKey: true }))
    await flushPromises()
    expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()

    // 外部 pointerdown 关闭。
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, altKey: true }))
    await flushPromises()
    await nextTick()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()

    // 分屏模式：目录跳转同时滚动编辑区行与预览锚点；切回 edit 自动收起并聚焦编辑器。
    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).props('meta')).toContain('字')
    await wrapper.get('[data-test="note-toc-toggle"]').trigger('click')
    await flushPromises()
    const splitItems = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-test="note-toc-item"]'),
    )
    splitItems[1]?.click()
    await flushPromises()
    expect(noteSourceEditorScrollToLine).toHaveBeenCalledWith(3)
    expect(scrollIntoView).toHaveBeenCalled()
    expect(document.querySelector('[data-test="note-toc-panel"]')).not.toBeNull()

    await wrapper.get('[data-test="note-view-edit"]').trigger('click')
    await flushPromises()
    await nextTick()
    expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()
    expect(noteSourceEditorFocus).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('移动端 xs 页脚仅显示字数，目录以全屏对话框展开并在跳转后关闭', async () => {
    display.smAndDown = true
    display.xs = true
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="notes-browser-open"]').trigger('click')
    await flushPromises()
    await expandAllFolders()
    await clickDocument('note-select-1')
    await flushPromises()
    const content = '# 总览\n\n## 小节'
    wrapper.findComponent(NoteSourceEditor).vm.$emit('update:content', content)
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).props('meta')).toBe(
      `${String(content.length)} 字`,
    )

    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-toc-toggle"]').trigger('click')
    await flushPromises()
    const panel = document.querySelector('[data-test="note-toc-panel"]')
    expect(panel).not.toBeNull()
    expect(panel?.classList.contains('notes-editor-toc-dialog')).toBe(true)

    // 对话框 model true 更新不关闭；false 关闭。
    const dialog = wrapper
      .findAllComponents(VDialog)
      .find((component) => component.props('modelValue'))
    expect(dialog).toBeDefined()
    dialog?.vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(document.querySelector('[data-test="note-toc-panel"]')).not.toBeNull()
    dialog?.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()

    // 重新打开并点击标题：分屏滚动编辑区行、预览锚点并自动关闭。
    await wrapper.get('[data-test="note-toc-toggle"]').trigger('click')
    await flushPromises()
    const previewElement = document.createElement('div')
    previewElement.dataset['test'] = 'note-preview'
    const heading = document.createElement('h1')
    heading.textContent = '总览'
    previewElement.append(heading)
    document.body.append(previewElement)
    const scrollSpy = vi.fn()
    Object.defineProperty(heading, 'scrollIntoView', { configurable: true, value: scrollSpy })
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-test="note-toc-item"]'),
    )
    items[0]?.click()
    await flushPromises()
    await nextTick()
    expect(noteSourceEditorScrollToLine).toHaveBeenCalledWith(1)
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start' })
    await vi.waitFor(() => {
      expect(document.querySelector('[data-test="note-toc-panel"]')).toBeNull()
    })
    expect(noteSourceEditorFocus).toHaveBeenCalled()
    wrapper.unmount()
  })
})
