import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { VSelect, VTextField } from 'vuetify/components'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note, NoteQuery } from '@/api/notes'
import NotePreview from '@/components/notes/NotePreview.vue'
import NoteSourceEditor from '@/components/notes/NoteSourceEditor.vue'
import NotesTreeLevel from '@/components/notes/NotesTreeLevel.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import router from '@/router'
import { useNotesStore } from '@/stores/notes'
import NotesView from '@/views/NotesView.vue'

import {
  copyMarkdownNoteFixtures,
  copyPluginDefinitionFixtures,
  folderFixtures,
  pluginConfigFixture,
  toNoteDetail,
} from '../fixtures/entities'
import { NoteSourceEditorStub, noteSourceEditorRunCommand } from '../fixtures/noteEditorStub'
import { NotePreviewStub } from '../fixtures/notePreviewStub'
import { at, required } from '../utils/data'
beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/NotesView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

const mocks = vi.hoisted(() => ({
  listPage: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  moveNote: vi.fn(),
  remove: vi.fn(),
  listFolders: vi.fn(),
  createFolder: vi.fn(),
  updateFolder: vi.fn(),
  moveFolder: vi.fn(),
  removeFolder: vi.fn(),
  listDefinitions: vi.fn(),
  listConfigs: vi.fn(),
  updateConfigs: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  list: mocks.listPage,
  get: mocks.get,
  create: mocks.create,
  update: mocks.update,
  move: mocks.moveNote,
  remove: mocks.remove,
}))
vi.mock('@/api/folders', () => ({
  list: mocks.listFolders,
  create: mocks.createFolder,
  update: mocks.updateFolder,
  move: mocks.moveFolder,
  remove: mocks.removeFolder,
}))
vi.mock('@/api/plugins', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/plugins')>()
  return {
    ...actual,
    listDefinitions: mocks.listDefinitions,
    listConfigs: mocks.listConfigs,
    updateConfigs: mocks.updateConfigs,
  }
})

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

interface MountedView {
  wrapper: VueWrapper
  store: ReturnType<typeof useNotesStore>
  router: Router
}

async function makeRouter(initialPath = '/notes'): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/notes', component: { template: '<div />' } }],
  })
  await router.push(initialPath)
  await router.isReady()
  return router
}

async function mountView(initialPath?: string): Promise<MountedView> {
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
  return { wrapper, store, router }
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

function noteTitleValue(wrapper: VueWrapper): string {
  return (wrapper.get('input[data-test="note-title"]').element as HTMLInputElement).value
}

async function fillNoteTitle(wrapper: VueWrapper, value: string): Promise<void> {
  await wrapper.get('input[data-test="note-title"]').setValue(value)
}

function select(wrapper: VueWrapper, testId: string): VueWrapper<VSelect> {
  const component = wrapper
    .findAllComponents(VSelect)
    .find((item) => item.attributes('data-test') === testId)
  if (component === undefined) {
    throw new Error(`找不到选择框：${testId}`)
  }
  return component
}

async function submitFolder(): Promise<void> {
  const form = document.querySelector('form')
  if (form === null) {
    throw new Error('找不到文件夹表单')
  }
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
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

/** 展开文档头的「更多操作」菜单，菜单内容通过传送层渲染到 document.body。 */
async function openMoreMenu(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-test="note-more-menu"]').trigger('click')
  await flushPromises()
}

async function clickFolderAction(
  wrapper: VueWrapper,
  action: 'folder-delete' | 'folder-edit' | 'folder-plugins',
  id: number,
): Promise<void> {
  await wrapper.get(`[data-test="folder-actions-${String(id)}"]`).trigger('click')
  await flushPromises()
  await clickDocument(`${action}-${String(id)}`)
}

beforeEach(() => {
  display.smAndDown = false
  Object.values(mocks).forEach((mock) => mock.mockReset())
  noteSourceEditorRunCommand.mockReset()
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
  mocks.listDefinitions.mockImplementation(() => Promise.resolve(copyPluginDefinitionFixtures()))
  mocks.listConfigs.mockResolvedValue([])
  mocks.updateConfigs.mockResolvedValue([])
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('NotesView', () => {
  it('文档头含面包屑、保存状态、更多菜单与带文字主操作，格式工具栏按四组渲染', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()

    // 页面级页头已移除：标题、副标题与页头新建按钮都不再渲染。
    expect(wrapper.find('.notes-view-header').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-create"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-create-browser"]').exists()).toBe(true)

    // 文档头面包屑：全部笔记 / 工作 / 项目 / 项目决策记录。
    const header = wrapper.get('.notes-editor-doc-header')
    const breadcrumb = header.get('[data-test="note-breadcrumb"]')
    expect(breadcrumb.text()).toContain('全部笔记')
    expect(breadcrumb.text()).toContain('工作')
    expect(breadcrumb.text()).toContain('项目')
    expect(breadcrumb.text()).toContain('项目决策记录')

    // 保存状态跟随 dirty 切换。
    expect(header.get('[data-test="note-save-status"]').text()).toContain('已保存')
    await fillNoteTitle(wrapper, '尚未保存的标题')
    expect(header.get('[data-test="note-save-status"]').text()).toContain('未保存')

    // 保存是整页唯一填充色主操作，带文字与快捷键提示。
    const save = header.get('[data-test="note-save"]')
    expect(save.classes()).toContain('v-btn--variant-flat')
    expect(save.text()).toContain('保存笔记')
    expect(save.text()).toContain('Ctrl S')
    expect(wrapper.findAll('.v-btn--variant-flat')).toHaveLength(1)

    // 插件与删除收进更多菜单，未展开时不在 DOM 中。
    expect(document.querySelector('[data-test="note-plugins-open"]')).toBeNull()
    expect(document.querySelector('[data-test="note-delete"]')).toBeNull()
    await openMoreMenu(wrapper)
    expect(document.querySelector('[data-test="note-plugins-open"]')).not.toBeNull()
    expect(document.querySelector('[data-test="note-delete"]')).not.toBeNull()

    // 格式工具栏：历史组在最左，共四组胶囊。
    const formatBar = wrapper.get('.notes-editor-format-bar')
    expect(formatBar.attributes('role')).toBe('toolbar')
    expect(
      formatBar
        .findAll('.v-btn-group')
        .map((group) => group.findAll('button').map((button) => button.attributes('data-test'))),
    ).toEqual([
      ['note-toolbar-undo', 'note-toolbar-redo'],
      ['note-toolbar-bold', 'note-toolbar-italic', 'note-toolbar-heading'],
      ['note-toolbar-bulletList', 'note-toolbar-orderedList'],
      ['note-toolbar-blockquote', 'note-toolbar-codeBlock'],
    ])

    // 右侧低对比元信息：Markdown · 行数 · 字数。
    const content = at(copyMarkdownNoteFixtures(), 0).content_md
    expect(formatBar.get('.notes-editor-meta').text()).toBe(
      `Markdown · ${String(content.split('\n').length)} 行 · ${String(content.length)} 字`,
    )

    // 所有图标按钮都有悬浮提示，且与无障碍名称一致。
    const testIds = [
      ...['bold', 'italic', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock'].map(
        (command) => `note-toolbar-${command}`,
      ),
      'note-toolbar-undo',
      'note-toolbar-redo',
      'note-view-edit',
      'note-view-preview',
      'note-view-split',
      'note-more-menu',
      'note-save',
    ]
    for (const testId of testIds) {
      const button = wrapper.get(`[data-test="${testId}"]`)
      expect(button.attributes('title'), testId).toBe(button.attributes('aria-label'))
      expect(button.attributes('title'), testId).not.toBe('')
    }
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
    expect(breadcrumb.text()).toContain('项目决策记录')
    expect(breadcrumb.text()).not.toContain('工作')
    wrapper.unmount()
  })

  it('三态展示模式正确切换编辑与预览，分屏实时同步草稿并保留标题', async () => {
    mocks.get.mockResolvedValueOnce({
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      resolved_plugins: { math_katex: true, mermaid: false, html_style: false },
    })
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(true)
    expect(wrapper.findComponent(NotePreview).exists()).toBe(false)

    await wrapper.get('[data-test="note-view-preview"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(false)
    expect(wrapper.findComponent(NotePreview).props('pluginKeys')).toEqual(['math_katex'])
    expect(wrapper.get('[data-test="note-title"]').isVisible()).toBe(true)
    for (const command of ['bold', 'italic', 'undo', 'redo']) {
      expect(
        wrapper.get(`[data-test="note-toolbar-${command}"]`).attributes('disabled'),
      ).toBeDefined()
    }

    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.notes-editor-body-split').exists()).toBe(true)
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(true)
    expect(wrapper.findComponent(NotePreview).exists()).toBe(true)
    wrapper.findComponent(NoteSourceEditor).vm.$emit('update:content', '# 分屏新正文')
    await flushPromises()
    expect(wrapper.findComponent(NotePreview).props('content')).toBe('# 分屏新正文')
    expect(wrapper.get('[data-test="note-title"]').isVisible()).toBe(true)

    await wrapper.get('[data-test="note-view-edit"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NoteSourceEditor).exists()).toBe(true)
    expect(wrapper.findComponent(NotePreview).exists()).toBe(false)
    expect(wrapper.get('[data-test="note-title"]').isVisible()).toBe(true)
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

    await fillNoteTitle(wrapper, '尚未保存的标题')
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
    expect(noteTitleValue(wrapper)).toBe('项目决策记录')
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

    await openMoreMenu(wrapper)
    await clickDocument('note-delete')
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

  it('移动端保留浏览面板入口与四组格式工具，插件与删除收进更多菜单', async () => {
    display.smAndDown = true
    const { wrapper } = await mountView()
    // 移动端浏览面板入口归位到文档头，无草稿时也必须可用。
    const browserOpen = wrapper.get('[data-test="notes-browser-open"]')
    expect(browserOpen.element.closest('.notes-editor-doc-header')).not.toBeNull()
    expect(browserOpen.attributes('aria-label')).toBe('打开笔记浏览面板')
    await browserOpen.trigger('click')
    await clickDocument('note-select-1')
    await flushPromises()

    expect(wrapper.findAll('.notes-editor-format-bar [data-test^="note-toolbar-"]')).toHaveLength(9)
    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.notes-editor-body-split-mobile').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-source-editor-stub"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-preview-stub"]').exists()).toBe(true)
    const save = wrapper.get('[data-test="note-save"]')
    expect(save.isVisible()).toBe(true)
    expect(save.attributes('disabled')).toBeUndefined()

    await openMoreMenu(wrapper)
    for (const testId of ['note-plugins-open', 'note-delete']) {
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
    wrapper.unmount()
  })

  it('文件夹浮层按 folder 作用域读取并保存三态完整快照', async () => {
    mocks.listConfigs.mockResolvedValueOnce([
      pluginConfigFixture('mermaid', 'folder', 1, 'enabled'),
    ])
    const { wrapper } = await mountView()
    await clickFolderAction(wrapper, 'folder-plugins', 1)

    expect(mocks.listConfigs).toHaveBeenCalledWith({ scope_type: 'folder', scope_id: 1 })
    expect(select(wrapper, 'plugin-state-folder-mermaid').props('modelValue')).toBe('enabled')
    select(wrapper, 'plugin-state-folder-math_katex').vm.$emit('update:modelValue', 'enabled')
    select(wrapper, 'plugin-state-folder-mermaid').vm.$emit('update:modelValue', 'inherit')
    select(wrapper, 'plugin-state-folder-html_style').vm.$emit('update:modelValue', 'disabled')
    mocks.updateConfigs.mockResolvedValueOnce([
      pluginConfigFixture('math_katex', 'folder', 1, 'enabled'),
      pluginConfigFixture('mermaid', 'folder', 1, 'inherit'),
      pluginConfigFixture('html_style', 'folder', 1, 'disabled'),
    ])
    await clickDocument('plugin-config-save-folder')

    expect(mocks.updateConfigs).toHaveBeenCalledWith({
      scope_type: 'folder',
      scope_id: 1,
      configs: [
        { plugin_key: 'math_katex', state: 'enabled' },
        { plugin_key: 'mermaid', state: 'inherit' },
        { plugin_key: 'html_style', state: 'disabled' },
      ],
    })
    expect(wrapper.find('[data-test="plugin-config-save-folder"]').exists()).toBe(false)
    expect(useSnackbarState().state.message).toBe('插件设置已保存。')
    wrapper.unmount()
  })

  it('笔记级三态按 note 作用域保存，刷新插件时保留源码编辑器实例', async () => {
    mocks.get.mockResolvedValueOnce({
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      resolved_plugins: { math_katex: true, mermaid: true, html_style: false },
    })
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    const editorElement = wrapper.get('[data-test="note-source-editor-stub"]').element
    await fillNoteTitle(wrapper, '尚未保存的标题')

    await openMoreMenu(wrapper)
    await clickDocument('note-plugins-open')
    await flushPromises()
    expect(mocks.listConfigs).toHaveBeenCalledWith({ scope_type: 'note', scope_id: 1 })
    select(wrapper, 'plugin-state-note-math_katex').vm.$emit('update:modelValue', 'disabled')
    select(wrapper, 'plugin-state-note-mermaid').vm.$emit('update:modelValue', 'inherit')
    select(wrapper, 'plugin-state-note-html_style').vm.$emit('update:modelValue', 'enabled')
    mocks.updateConfigs.mockResolvedValueOnce([
      pluginConfigFixture('math_katex', 'note', 1, 'disabled'),
      pluginConfigFixture('mermaid', 'note', 1, 'inherit'),
      pluginConfigFixture('html_style', 'note', 1, 'enabled'),
    ])
    mocks.get.mockResolvedValueOnce({
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      resolved_plugins: { math_katex: false, mermaid: true, html_style: true },
    })
    await clickDocument('plugin-config-save-note')

    expect(mocks.updateConfigs).toHaveBeenCalledWith({
      scope_type: 'note',
      scope_id: 1,
      configs: [
        { plugin_key: 'math_katex', state: 'disabled' },
        { plugin_key: 'mermaid', state: 'inherit' },
        { plugin_key: 'html_style', state: 'enabled' },
      ],
    })
    expect(mocks.get).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-test="note-source-editor-stub"]').element).toBe(editorElement)
    expect(wrapper.findComponent(NoteSourceEditor).props('content')).toBe(
      at(copyMarkdownNoteFixtures(), 0).content_md,
    )
    await wrapper.get('[data-test="note-view-split"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(NotePreview).props('pluginKeys')).toEqual([
      'html_style',
      'mermaid',
    ])
    expect(noteTitleValue(wrapper)).toBe('尚未保存的标题')
    expect(wrapper.find('[data-test="plugin-config-save-note"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('合并树支持折叠、当前位置高亮与全量笔记本地搜索', async () => {
    const { wrapper } = await mountView()
    expect(wrapper.find('[data-test="note-create-browser"]').exists()).toBe(true)
    expect(wrapper.find('.notes-browser-toolbar h2').exists()).toBe(false)
    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    expect(wrapper.find('[data-test="folder-select-2"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="note-select-1"]').exists()).toBe(false)
    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    expect(wrapper.find('[data-test="folder-select-2"]').exists()).toBe(true)

    await wrapper.get('[data-test="folder-select-1"]').trigger('click')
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

  it('侧栏头部提供标题与计数，新建为整行按钮，搜索提示就地显示且底部提示仅非搜索态出现', async () => {
    const { wrapper } = await mountView()
    const header = wrapper.get('.notes-browser-header')
    expect(header.get('h2').text()).toBe('笔记')
    expect(header.text()).toContain('共 3 篇')

    // 搜索框内嵌弱化，右侧补快捷键提示；新建文件夹入口保留为次级图标。
    expect(wrapper.get('.notes-browser-search').text()).toContain('Ctrl K')
    expect(wrapper.find('[data-test="folder-create"]').exists()).toBe(true)

    // 新建笔记是侧栏唯一主操作：整行按钮 + 左侧加号 + 右侧快捷键提示。
    const create = wrapper.get('[data-test="note-create-browser"]')
    expect(create.element.tagName).toBe('BUTTON')
    expect(create.classes()).toContain('notes-browser-create')
    expect(create.find('.mdi-plus').exists()).toBe(true)
    expect(create.text()).toContain('新建笔记')
    expect(create.text()).toContain('Ctrl N')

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

  it('新建校验标题、携带 Markdown 与树中选中文件夹，成功后补取详情并拦截重复保存', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="folder-select-1"]').trigger('click')
    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('请输入笔记标题。')
    expect(mocks.create).not.toHaveBeenCalled()

    await fillNoteTitle(wrapper, '  新笔记  ')
    wrapper.findComponent(NoteSourceEditor).vm.$emit('update:content', '# 新正文')
    await flushPromises()
    const created: Note = {
      ...at(copyMarkdownNoteFixtures(), 0),
      id: 4,
      folder_id: 1,
      title: '新笔记',
      content_md: '# 新正文',
    }
    const request = deferred<Note>()
    mocks.create.mockReturnValueOnce(request.promise)
    mocks.get.mockResolvedValueOnce(toNoteDetail(created))
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await wrapper.get('[data-test="note-save"]').trigger('click')
    expect(mocks.create).toHaveBeenCalledTimes(1)
    request.resolve(created)
    await flushPromises()

    expect(mocks.create).toHaveBeenCalledWith({
      title: '新笔记',
      content_md: '# 新正文',
      folder_id: 1,
    })
    expect(mocks.get).toHaveBeenCalledWith(4)
    expect(store.activeDetail?.resolved_plugins).toEqual({
      math_katex: false,
      mermaid: false,
      html_style: false,
    })
    expect(useSnackbarState().state.message).toBe('笔记已创建。')
    expect(noteTitleValue(wrapper)).toBe('新笔记')
    wrapper.unmount()
  })

  it('已有笔记无修改不提交，保存更新与失败提示均保留编辑器', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="note-save"]').trigger('click')
    expect(mocks.update).not.toHaveBeenCalled()

    await fillNoteTitle(wrapper, '更新标题')
    wrapper.findComponent(NoteSourceEditor).vm.$emit('update:content', '更新正文')
    const updated = {
      ...toNoteDetail(at(copyMarkdownNoteFixtures(), 0)),
      title: '更新标题',
      content_md: '更新正文',
    }
    mocks.update.mockResolvedValueOnce(updated)
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(1, {
      title: '更新标题',
      content_md: '更新正文',
      folder_id: 2,
    })
    expect(useSnackbarState().state.message).toBe('笔记修改已保存。')
    expect(wrapper.get('[data-test="note-saved-indicator"]').attributes('title')).toBe('已保存')

    await fillNoteTitle(wrapper, '失败标题')
    mocks.update.mockRejectedValueOnce(apiError('保存失败'))
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('保存失败')
    expect(noteTitleValue(wrapper)).toBe('失败标题')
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
    expect(noteTitleValue(wrapper)).toBe('项目决策记录')

    await wrapper.get('[data-test="note-create-browser"]').trigger('click')
    await fillNoteTitle(wrapper, '保留草稿')
    const created = { ...at(copyMarkdownNoteFixtures(), 0), id: 4, title: '保留草稿' }
    mocks.create.mockResolvedValueOnce(created)
    mocks.get.mockRejectedValueOnce(apiError('后台详情失败'))
    await wrapper.get('[data-test="note-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('后台详情失败')
    expect(noteTitleValue(wrapper)).toBe('保留草稿')
    wrapper.unmount()
  })

  it('文件夹新建与重命名支持父级，自身或后代会触发防环提示', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="folder-create"]').trigger('click')
    await submitFolder()
    expect(document.body.textContent).toContain('请输入文件夹名称。')
    await fillField(wrapper, 'folder-name', '  归档  ')
    const created: Folder = {
      ...at(folderFixtures, 0),
      id: 4,
      name: '归档',
      position: 2,
    }
    mocks.createFolder.mockResolvedValueOnce(created)
    await submitFolder()
    expect(mocks.createFolder).toHaveBeenCalledWith({ name: '归档', parent_id: null })
    expect(useSnackbarState().state.message).toBe('文件夹已创建。')

    await clickFolderAction(wrapper, 'folder-edit', 1)
    select(wrapper, 'folder-parent').vm.$emit('update:modelValue', 2)
    await flushPromises()
    expect(document.querySelector('[data-test="folder-cycle-warning"]')?.textContent).toContain(
      '不能将文件夹移动到自身或其子文件夹中',
    )
    await submitFolder()
    expect(mocks.updateFolder).not.toHaveBeenCalled()
    select(wrapper, 'folder-parent').vm.$emit('update:modelValue', 3)
    await flushPromises()
    expect(document.querySelector('[data-test="folder-cycle-warning"]')).toBeNull()
    mocks.updateFolder.mockResolvedValueOnce({ ...folderFixtures[0], parent_id: 3 })
    await submitFolder()
    expect(mocks.updateFolder).toHaveBeenCalledWith(1, { name: '工作', parent_id: 3 })
    expect(useSnackbarState().state.message).toBe('文件夹修改已保存。')
    wrapper.unmount()
  })

  it('删除选中文件夹后调整筛选与详情并刷新，接口失败时保留目标', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-test="folder-select-2"]').trigger('click')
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
    await openMoreMenu(wrapper)
    await clickDocument('note-delete')
    await clickDocument('note-delete-confirm')
    expect(useSnackbarState().state.message).toContain('删除失败')
    expect(wrapper.find('[data-test="note-title"]').exists()).toBe(true)

    mocks.remove.mockResolvedValueOnce(undefined)
    await clickDocument('note-delete-confirm')
    expect(mocks.remove).toHaveBeenCalledWith(1)
    expect(wrapper.text()).toContain('选择一篇笔记开始编辑')
    expect(useSnackbarState().state.message).toBe('笔记已删除。')
    wrapper.unmount()
  })

  it('拖拽移动当前笔记后同步位置与保存基线，同时保留标题未保存状态', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-test="note-select-1"]').trigger('click')
    await flushPromises()
    await fillNoteTitle(wrapper, '尚未保存的标题')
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
    expect(noteTitleValue(wrapper)).toBe('尚未保存的标题')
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

  it('真空态与筛选空态分别提供新建和清除入口', async () => {
    mocks.listPage.mockResolvedValue(notePage([]))
    mocks.listFolders.mockResolvedValue([])
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('还没有笔记')
    await wrapper.find('.notes-browser .app-empty-state .v-btn').trigger('click')
    expect(wrapper.find('[data-test="note-title"]').exists()).toBe(true)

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
    expect(noteTitleValue(opened.wrapper)).toBe('会议清单')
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
    expect(noteTitleValue(wrapper)).toBe('项目决策记录')

    await router.push('/notes?note=2')
    await flushPromises()
    expect(mocks.get).toHaveBeenLastCalledWith(2)
    expect(noteTitleValue(wrapper)).toBe('会议清单')
    expect(router.currentRoute.value.query['note']).toBe('2')
    wrapper.unmount()
  })
})
