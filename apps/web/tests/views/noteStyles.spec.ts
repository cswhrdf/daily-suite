import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'
import type { NoteStyle } from '@/api/styles'
import AppConfirmDialog from '@/components/shared/AppConfirmDialog.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { AUTOSAVE_DEBOUNCE_MS } from '@/composables/useNoteAutosave'
import { useNotesStore } from '@/stores/notes'
import { useStylesStore } from '@/stores/styles'
import { useUiStore } from '@/stores/ui'
import NoteStylesView from '@/views/NoteStylesView.vue'

import { StyleCssEditorStub, styleCssEditorRunHistory } from '../fixtures/styleCssEditorStub'
import { StylePreviewPanelStub } from '../fixtures/stylePreviewPanelStub'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/NoteStylesView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

const mocks = vi.hoisted(() => ({
  listStyles: vi.fn(),
  createStyle: vi.fn(),
  updateStyle: vi.fn(),
  deleteStyle: vi.fn(),
  setStyleGlobal: vi.fn(),
  listNotes: vi.fn(),
  listFolders: vi.fn(),
}))

vi.mock('@/api/styles', () => ({
  listStyles: mocks.listStyles,
  createStyle: mocks.createStyle,
  updateStyle: mocks.updateStyle,
  deleteStyle: mocks.deleteStyle,
  setStyleGlobal: mocks.setStyleGlobal,
}))
vi.mock('@/api/notes', () => ({
  list: mocks.listNotes,
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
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

const viewStubs = {
  StyleCssEditor: StyleCssEditorStub,
  StylePreviewPanel: StylePreviewPanelStub,
}

class MockResizeObserver {
  static instances: MockResizeObserver[] = []
  callback: ResizeObserverCallback
  disconnected = false
  observed: Element | null = null

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    MockResizeObserver.instances.push(this)
  }

  observe(target: Element): void {
    this.observed = target
  }

  unobserve(target: Element): void {
    if (this.observed === target) {
      this.observed = null
    }
  }

  disconnect(): void {
    this.disconnected = true
  }

  emit(entries: { contentRect: { width: number } }[]): void {
    this.callback(entries as unknown as ResizeObserverEntry[], this)
  }
}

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

function styleFixture(overrides: Partial<NoteStyle> = {}): NoteStyle {
  return {
    id: 1,
    name: '论文排版',
    css: '.paper{font-size:14px}',
    is_global: false,
    updated_at: '2026-12-03T08:00:00Z',
    ...overrides,
  }
}

function noteFixture(overrides: Partial<Note> = {}): Note {
  return {
    id: 1,
    folder_id: null,
    title: '笔记',
    content_md: '',
    content_text: '',
    position: 0,
    version: 0,
    created_at: '2026-11-20T08:00:00Z',
    updated_at: '2026-11-20T08:00:00Z',
    ...overrides,
  }
}

function folderFixture(overrides: Partial<Folder> = {}): Folder {
  return {
    id: 1,
    parent_id: null,
    name: '文件夹',
    position: 0,
    created_at: '2026-11-20T08:00:00Z',
    updated_at: '2026-11-20T08:00:00Z',
    ...overrides,
  }
}

/** 从当前 store 取指定 id 的样式，找不到时回退为带该 id 的夹具，便于驱动删除流程。 */
function styleById(store: ReturnType<typeof useStylesStore>, id: number): NoteStyle {
  return store.styles.find((style) => style.id === id) ?? styleFixture({ id })
}

interface Mounted {
  wrapper: VueWrapper
  stylesStore: ReturnType<typeof useStylesStore>
  notesStore: ReturnType<typeof useNotesStore>
  uiStore: ReturnType<typeof useUiStore>
  router: Router
}

async function makeRouter(path = '/notes/styles'): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes/styles', component: { template: '<div />' } },
      { path: '/notes', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

async function mountView(): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = await makeRouter()
  const wrapper = mount(NoteStylesView, {
    attachTo: document.body,
    global: { plugins: [pinia, router], stubs: viewStubs },
  })
  await flushPromises()
  return {
    wrapper,
    stylesStore: useStylesStore(pinia),
    notesStore: useNotesStore(pinia),
    uiStore: useUiStore(pinia),
    router,
  }
}

/** 通过校验后触发一次确认框提交。 */
async function clickDocument(testId: string): Promise<void> {
  const element = document.querySelector(`[data-test="${testId}"]`)
  if (!(element instanceof HTMLElement)) {
    throw new Error(`找不到元素：${testId}`)
  }
  element.click()
  await flushPromises()
}

async function setInput(wrapper: VueWrapper, testId: string, value: string): Promise<void> {
  const input = wrapper.get(`[data-test="${testId}"] input`)
  await input.setValue(value)
  await flushPromises()
}

beforeEach(() => {
  display.smAndDown = false
  Object.values(mocks).forEach((mock) => mock.mockReset())
  styleCssEditorRunHistory.mockReset()
  MockResizeObserver.instances = []
  localStorage.clear()
  mocks.listStyles.mockResolvedValue([styleFixture()])
  mocks.listNotes.mockResolvedValue([])
  mocks.listFolders.mockResolvedValue([])
  useSnackbarState().dismiss()
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('NoteStylesView', () => {
  it('首次加载显示骨架，列表为空展示空态与占位，加载失败可重试', async () => {
    const pending = deferred<NoteStyle[]>()
    mocks.listStyles.mockReset().mockReturnValueOnce(pending.promise)
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = await makeRouter()
    const wrapper = mount(NoteStylesView, {
      attachTo: document.body,
      global: { plugins: [pinia, router], stubs: viewStubs },
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.v-skeleton-loader').exists()).toBe(true)

    pending.resolve([])
    await flushPromises()
    expect(wrapper.find('[data-test="styles-empty-state"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="styles-placeholder"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="styles-global-count"]').text()).toContain('0')
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }),
    )
    wrapper.unmount()

    mocks.listStyles.mockReset().mockRejectedValueOnce(apiError('列表失败'))
    const failed = await mountView()
    expect(failed.wrapper.get('[data-test="styles-error-state"]').text()).toContain('列表失败')
    mocks.listStyles.mockResolvedValueOnce([styleFixture()])
    await failed.wrapper.get('[data-test="styles-error-state"] .v-btn').trigger('click')
    await flushPromises()
    expect(failed.wrapper.find('[data-test="style-row-1"]').exists()).toBe(true)
    failed.wrapper.unmount()
  })

  it('重访样式页时按缓存选中项恢复编辑草稿，刷新不覆盖未保存修改', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = await makeRouter()
    const first = mount(NoteStylesView, {
      attachTo: document.body,
      global: { plugins: [pinia, router], stubs: viewStubs },
    })
    await flushPromises()
    expect(useStylesStore(pinia).selectedId).toBe(1)
    first.unmount()

    const refresh = deferred<NoteStyle[]>()
    mocks.listStyles.mockReset().mockReturnValueOnce(refresh.promise)
    const second = mount(NoteStylesView, {
      attachTo: document.body,
      global: { plugins: [pinia, router], stubs: viewStubs },
    })
    await flushPromises()

    expect(
      (second.get('[data-test="style-name-input"] input').element as HTMLInputElement).value,
    ).toBe('论文排版')
    expect(second.findComponent(StyleCssEditorStub).props('css')).toBe('.paper{font-size:14px}')

    await setInput(second, 'style-name-input', '未保存修改')
    refresh.resolve([styleFixture({ name: '刷新名称', css: '.refreshed{}' })])
    await flushPromises()

    expect(
      (second.get('[data-test="style-name-input"] input').element as HTMLInputElement).value,
    ).toBe('未保存修改')
    expect(second.findComponent(StyleCssEditorStub).props('css')).toBe('.paper{font-size:14px}')

    mocks.updateStyle.mockResolvedValueOnce(
      styleFixture({ name: '未保存修改', css: '.paper{font-size:14px}' }),
    )
    await second.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    expect(mocks.updateStyle).toHaveBeenCalledWith(1, {
      name: '未保存修改',
      css: '.paper{font-size:14px}',
    })
    second.unmount()
  })

  it('加载样式后选中首项并展示绑定计数元信息，刷新失败显示内联错误', async () => {
    mocks.listFolders.mockResolvedValueOnce([
      folderFixture({ style_ids: [1] }),
      folderFixture({ id: 2, name: '无样式文件夹' }),
    ])
    mocks.listNotes.mockResolvedValueOnce([
      noteFixture({ id: 2, style_ids: [1] }),
      noteFixture({ id: 3, title: '无样式笔记' }),
    ])
    const { wrapper, stylesStore } = await mountView()

    expect(wrapper.get('[data-test="style-name-input"] input').element).toHaveProperty(
      'value',
      '论文排版',
    )
    expect(wrapper.get('[data-test="style-row-1"]').text()).toContain('1 个文件夹')
    expect(wrapper.get('[data-test="style-row-1"]').text()).toContain('1 篇笔记')
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('已保存')

    mocks.listStyles.mockRejectedValueOnce(apiError('刷新失败'))
    await expect(stylesStore.fetchStyles()).rejects.toMatchObject({ message: '刷新失败' })
    await flushPromises()
    expect(wrapper.text()).toContain('刷新失败')
    mocks.listStyles.mockResolvedValueOnce([styleFixture({ name: '更新名称' })])
    await wrapper.get('.note-styles-list .v-alert button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-row-1"]').text()).toContain('更新名称')
    wrapper.unmount()
  })

  it('未绑定样式显示未绑定元信息，移动端在列表与编辑器间切换', async () => {
    mocks.listStyles.mockResolvedValue([
      styleFixture(),
      styleFixture({ id: 2, name: '第二份', css: '.second{}' }),
    ])
    display.smAndDown = true
    const { wrapper, router } = await mountView()
    expect(wrapper.get('[data-test="style-row-1"]').text()).toContain('未绑定')
    expect(wrapper.find('[data-test="styles-mobile-back-notes"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="styles-mobile-back-list"]').exists()).toBe(false)

    await wrapper.get('[data-test="style-row-1"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="styles-mobile-back-list"]').exists()).toBe(true)
    await wrapper.get('[data-test="styles-mobile-back-list"]').trigger('click')
    expect(wrapper.find('[data-test="style-row-1"]').exists()).toBe(true)

    // 切换另一份样式时在移动端直接进入编辑器面板。
    await wrapper.get('[data-test="style-row-2"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="styles-mobile-back-list"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="style-name-input"] input').element).toHaveProperty(
      'value',
      '第二份',
    )

    await wrapper.get('[data-test="styles-mobile-back-list"]').trigger('click')
    await wrapper.get('[data-test="styles-mobile-back-notes"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })
    wrapper.unmount()
  })

  it('桌面返回笔记、新建样式自动创建、名称校验、复制、撤销重做与重置', async () => {
    const clipboardWrite = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWrite },
    })
    const { wrapper, router, stylesStore } = await mountView()

    await wrapper.get('[data-test="styles-back-notes"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })
    await router.push('/notes/styles')
    await flushPromises()

    await wrapper.get('[data-test="style-new"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-row-draft"]').text()).toContain('未命名样式')
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('输入名称后自动创建')
    expect(wrapper.get('[data-test="style-save"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="style-delete"]').attributes('disabled')).toBeDefined()
    expect(
      wrapper.get('[data-test="style-editor-global-switch"]').attributes('disabled'),
    ).toBeDefined()

    // 名称为空但已有草稿时保存按钮可点，点击只做必填校验不发请求。
    const editor = wrapper.findComponent(StyleCssEditorStub)
    editor.vm.$emit('update:css', '.new{color:red}')
    await flushPromises()
    expect(wrapper.get('[data-test="style-save"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('请输入样式名称。')
    expect(mocks.createStyle).not.toHaveBeenCalled()

    await setInput(wrapper, 'style-name-input', '新样式')
    expect(wrapper.get('[data-test="style-css-stats"]').text()).toContain('1 行')
    expect(editor.props('css')).toBe('.new{color:red}')

    editor.vm.$emit('history-change', true, false)
    await flushPromises()
    await wrapper.get('[data-test="style-css-undo"]').trigger('click')
    expect(styleCssEditorRunHistory).toHaveBeenLastCalledWith('undo')
    editor.vm.$emit('history-change', false, true)
    await flushPromises()
    await wrapper.get('[data-test="style-css-redo"]').trigger('click')
    expect(styleCssEditorRunHistory).toHaveBeenLastCalledWith('redo')
    expect(editor.props('css')).toBe('.new{color:red}')

    await wrapper.get('[data-test="style-css-copy"]').trigger('click')
    await flushPromises()
    expect(clipboardWrite).toHaveBeenCalledWith('.new{color:red}')
    expect(useSnackbarState().state.message).toBe('已复制样式 CSS。')
    clipboardWrite.mockRejectedValueOnce(new Error('剪贴板不可用'))
    await wrapper.get('[data-test="style-css-copy"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toBe('复制失败，请手动复制。')

    const created = styleFixture({ id: 5, name: '新样式', css: '.new{color:red}' })
    mocks.createStyle.mockResolvedValueOnce(created)
    await wrapper.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    expect(mocks.createStyle).toHaveBeenCalledWith({
      name: '新样式',
      css: '.new{color:red}',
    })
    expect(useSnackbarState().state.message).toContain('已创建')
    expect(stylesStore.selectedId).toBe(5)
    expect(wrapper.find('[data-test="style-row-draft"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('已保存')
    expect(wrapper.get('[data-test="style-delete"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-test="style-new"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="style-row-draft"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="style-delete"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('手动保存覆盖空结果、可重试与非重试失败、忙态去重与重试按钮', async () => {
    const { wrapper, stylesStore } = await mountView()
    const shell = wrapper.vm as unknown as {
      manualSave: () => Promise<void>
    }

    // 干净时手动保存直接返回，不发请求。
    await shell.manualSave()
    expect(mocks.updateStyle).not.toHaveBeenCalled()

    const updateSpy = vi.spyOn(stylesStore, 'update').mockResolvedValueOnce(undefined)
    await setInput(wrapper, 'style-name-input', '改名')
    await wrapper.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    expect(updateSpy).toHaveBeenCalledOnce()
    updateSpy.mockRestore()
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('未保存')

    mocks.updateStyle.mockResolvedValueOnce(styleFixture({ name: '改名' }))
    await wrapper.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('已保存')

    // 可重试错误进入离线排队，手动失败只弹一次回滚提示。
    await setInput(wrapper, 'style-name-input', '失败名')
    mocks.updateStyle.mockRejectedValueOnce(apiError('保存失败'))
    await wrapper.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('离线排队')
    expect(useSnackbarState().state.message).toContain('保存失败')
    expect(wrapper.find('[data-test="style-save-retry"]').exists()).toBe(false)

    // 不可重试错误进入 error 态并展示重试按钮。
    mocks.updateStyle.mockRejectedValueOnce(
      new ApiError('validation', 'apiErrors.validation', '名称不合法', 400),
    )
    await wrapper.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('保存失败：名称不合法')
    expect(wrapper.find('[data-test="style-save-retry"]').exists()).toBe(true)

    mocks.updateStyle.mockResolvedValueOnce(styleFixture({ name: '失败名' }))
    await wrapper.get('[data-test="style-save-retry"]').trigger('click')
    await flushPromises()
    expect(mocks.updateStyle).toHaveBeenCalledTimes(4)
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('已保存')
    expect(wrapper.find('[data-test="style-save-retry"]').exists()).toBe(false)

    // 保存中重复点击不重复发请求，按钮进入 loading 并禁用。
    const pending = deferred<NoteStyle>()
    mocks.updateStyle.mockReturnValueOnce(pending.promise)
    await setInput(wrapper, 'style-name-input', '仍要保存')
    await wrapper.get('[data-test="style-save"]').trigger('click')
    expect(mocks.updateStyle).toHaveBeenCalledTimes(5)
    await shell.manualSave()
    expect(mocks.updateStyle).toHaveBeenCalledTimes(5)
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('保存中…')
    pending.resolve(styleFixture({ name: '仍要保存' }))
    await flushPromises()
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('已保存')
    wrapper.unmount()
  })

  it('全局绑定开关支持开启、撤销、停用确认、失败回滚与编辑区同步', async () => {
    mocks.listStyles.mockResolvedValue([styleFixture(), styleFixture({ id: 2, name: '底色' })])
    const { wrapper, stylesStore } = await mountView()

    mocks.setStyleGlobal.mockResolvedValueOnce(styleFixture({ is_global: true }))
    await wrapper.get('[data-test="style-global-switch-1"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-global-switch-1"]').attributes('aria-checked')).toBe(
      'true',
    )
    expect(wrapper.get('[data-test="style-row-1"]').text()).toContain('全局绑定')
    expect(useSnackbarState().state.message).toContain('已加入全局绑定')

    mocks.setStyleGlobal.mockResolvedValueOnce(styleFixture({ is_global: false }))
    useSnackbarState().runAction()
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('已撤销')
    expect(wrapper.get('[data-test="style-global-switch-1"]').attributes('aria-checked')).toBe(
      'false',
    )

    mocks.setStyleGlobal.mockRejectedValueOnce(apiError('绑定失败'))
    await wrapper.get('[data-test="style-global-switch-1"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('绑定失败')

    // 停用需确认：取消先关闭，确认后才切换。
    await wrapper.get('[data-test="style-row-2"]').trigger('click')
    await flushPromises()
    stylesStore.styles = stylesStore.styles.map((style) =>
      style.id === 2 ? { ...style, is_global: true } : style,
    )
    mocks.setStyleGlobal.mockResolvedValueOnce(
      styleFixture({ id: 2, name: '底色', is_global: false }),
    )
    await wrapper.get('[data-test="style-editor-global-switch"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('停用全局绑定？')
    await clickDocument('style-confirm-cancel')
    expect(document.body.textContent).not.toContain('停用全局绑定？')

    await wrapper.get('[data-test="style-editor-global-switch"]').trigger('click')
    await flushPromises()
    await clickDocument('style-confirm-submit')
    expect(useSnackbarState().state.message).toContain('已移出全局绑定')
    expect(mocks.setStyleGlobal).toHaveBeenCalledWith(2, false)

    // 撤销失败时提示回滚。
    mocks.setStyleGlobal.mockRejectedValueOnce(apiError('撤销失败'))
    useSnackbarState().runAction()
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('撤销失败')

    // 请求进行中再次点击不重复发送，开关禁用。
    mocks.setStyleGlobal.mockClear()
    const pending = deferred<NoteStyle>()
    mocks.setStyleGlobal.mockReturnValueOnce(pending.promise)
    const switchButton = wrapper.get('[data-test="style-global-switch-1"]')
    await switchButton.trigger('click')
    await switchButton.trigger('click')
    ;(
      wrapper.vm as unknown as { requestGlobalToggle: (style: NoteStyle) => void }
    ).requestGlobalToggle(stylesStore.styles[0] as NoteStyle)
    expect(mocks.setStyleGlobal).toHaveBeenCalledTimes(1)
    expect(switchButton.attributes('disabled')).toBeDefined()
    pending.resolve(styleFixture({ id: 1, is_global: true }))
    await flushPromises()
    wrapper.unmount()
  })

  it('确认框关闭守卫与无目标提交安全返回', async () => {
    const { wrapper, stylesStore } = await mountView()
    const vm = wrapper.vm as unknown as {
      handleConfirm: () => Promise<void>
      closeConfirm: () => void
      handleConfirmUpdate: (value: boolean) => void
      requestDelete: (style: NoteStyle) => void
    }
    await vm.handleConfirm()
    vm.closeConfirm()
    vm.handleConfirmUpdate(true)
    vm.handleConfirmUpdate(false)
    expect(mocks.deleteStyle).not.toHaveBeenCalled()

    vm.requestDelete(styleById(stylesStore, 1))
    await flushPromises()
    const pending = deferred<undefined>()
    mocks.deleteStyle.mockReturnValueOnce(pending.promise)
    const confirming = vm.handleConfirm()
    vm.closeConfirm()
    await vm.handleConfirm()
    pending.resolve(undefined)
    await confirming
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('已删除')
    wrapper.unmount()
  })

  it('删除覆盖未绑定、已绑定清理、全局与非全局文案、取消、空结果与失败', async () => {
    mocks.listStyles.mockResolvedValue([
      styleFixture({ id: 1 }),
      styleFixture({ id: 2, name: '全局', is_global: true }),
      styleFixture({ id: 3, name: '已绑定' }),
    ])
    mocks.listFolders.mockResolvedValue([folderFixture({ style_ids: [3] })])
    mocks.listNotes.mockResolvedValue([noteFixture({ id: 9, style_ids: [3] })])
    const { wrapper, stylesStore } = await mountView()
    const vm = wrapper.vm as unknown as { requestDelete: (style: NoteStyle) => void }
    const requestDelete = async (id: number): Promise<void> => {
      vm.requestDelete(styleById(stylesStore, id))
      await flushPromises()
    }

    // 已绑定且全局：文案提示清理绑定。
    await wrapper.get('[data-test="style-row-2"]').trigger('click')
    await flushPromises()
    await requestDelete(2)
    expect(document.body.textContent).toContain('删除并清理绑定')
    const dialog = wrapper.findComponent(AppConfirmDialog)
    dialog.vm.$emit('cancel')
    await flushPromises()
    expect(wrapper.findComponent(AppConfirmDialog).props('modelValue')).toBe(false)

    mocks.deleteStyle.mockResolvedValueOnce(undefined)
    await requestDelete(2)
    await clickDocument('style-confirm-submit')
    expect(useSnackbarState().state.message).toContain('已删除')
    expect(stylesStore.styles.some((style) => style.id === 2)).toBe(false)

    // 已绑定非全局：同样要求清理确认。
    await wrapper.get('[data-test="style-row-3"]').trigger('click')
    await flushPromises()
    await requestDelete(3)
    expect(document.body.textContent).toContain('1 个文件夹')
    await clickDocument('style-confirm-submit')

    // 未绑定：简单确认文案。
    await wrapper.get('[data-test="style-row-1"]').trigger('click')
    await flushPromises()
    await requestDelete(1)
    expect(document.body.textContent).toContain('此操作不可撤销。')
    await clickDocument('style-confirm-submit')

    // 空结果不提示删除成功，失败提示回滚。
    mocks.listStyles.mockResolvedValue([styleFixture({ id: 4 })])
    await stylesStore.fetchStyles()
    await flushPromises()
    const removeSpy = vi.spyOn(stylesStore, 'remove').mockResolvedValueOnce(false)
    await wrapper.get('[data-test="style-row-4"]').trigger('click')
    await flushPromises()
    await requestDelete(4)
    await clickDocument('style-confirm-submit')
    expect(removeSpy).toHaveBeenCalledWith(4)
    removeSpy.mockRestore()

    mocks.deleteStyle.mockRejectedValueOnce(apiError('删除失败'))
    await requestDelete(4)
    await clickDocument('style-confirm-submit')
    expect(useSnackbarState().state.message).toContain('删除失败')

    // 删除最后一项后回到列表态（移动端）。
    display.smAndDown = true
    await requestDelete(4)
    await clickDocument('style-confirm-submit')
    await flushPromises()
    expect(wrapper.find('[data-test="styles-empty-state"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('快捷键与 F2：保存、聚焦名称、忽略被阻止或浮层中的按键', async () => {
    const { wrapper, uiStore } = await mountView()
    const nameInput = wrapper.get('[data-test="style-name-input"] input').element
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }),
    )
    expect(document.activeElement).toBe(nameInput)

    const blocked = new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true })
    blocked.preventDefault()
    window.dispatchEvent(blocked)

    const other = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true })
    window.dispatchEvent(other)

    const overlay = document.createElement('div')
    overlay.className = 'v-overlay--active'
    overlay.innerHTML = '<div role="dialog" />'
    document.body.append(overlay)
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }),
    )
    overlay.remove()

    mocks.updateStyle.mockResolvedValueOnce(styleFixture())
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
    )
    await flushPromises()
    expect(uiStore.registeredShortcuts).toEqual(
      expect.arrayContaining([
        { id: 'saveNote', scope: 'page' },
        { id: 'rename', scope: 'page' },
      ]),
    )
    wrapper.unmount()
  })

  it('未保存离开确认覆盖取消、二次拦截、放弃、保存并离开与保存失败', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/notes/styles', component: NoteStylesView },
        { path: '/notes', component: { template: '<div data-test="notes-target" />' } },
      ],
    })
    await router.push('/notes/styles')
    await router.isReady()
    const wrapper = mount(
      { template: '<router-view />' },
      {
        attachTo: document.body,
        global: { plugins: [pinia, router], stubs: viewStubs },
      },
    )
    await flushPromises()
    await wrapper.get('[data-test="style-name-input"] input').setValue('未保存')
    await flushPromises()

    // 自动 flush 失败（接口未返回成功）后仍脏 → 弹三选弹窗；弹窗期间再次导航被拦截。
    void router.push('/notes')
    await flushPromises()
    expect(document.body.textContent).toContain('离开前要保存修改吗？')
    expect(document.body.textContent).toContain('保存并离开')
    void router.push('/notes')
    await flushPromises()
    await clickDocument('style-leave-cancel')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/notes/styles')

    void router.push('/notes')
    await flushPromises()
    await clickDocument('style-leave-discard')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })

    // 自动 flush 成功时不弹窗直接离开。
    await router.push('/notes/styles')
    await flushPromises()
    await wrapper.get('[data-test="style-name-input"] input').setValue('自动保存')
    await flushPromises()
    mocks.updateStyle.mockResolvedValueOnce(styleFixture({ name: '自动保存' }))
    await router.push('/notes')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/notes')

    // 弹窗内「保存并离开」：成功放行，失败展示错误并留在当前页。
    await router.push('/notes/styles')
    await flushPromises()
    await wrapper.get('[data-test="style-name-input"] input').setValue('手动保存')
    await flushPromises()
    mocks.updateStyle.mockRejectedValueOnce(apiError('自动保存失败'))
    void router.push('/notes')
    await flushPromises()
    mocks.updateStyle.mockResolvedValueOnce(styleFixture({ name: '手动保存' }))
    await clickDocument('style-leave-save')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })

    await router.push('/notes/styles')
    await flushPromises()
    await wrapper.get('[data-test="style-name-input"] input').setValue('失败保存')
    await flushPromises()
    mocks.updateStyle.mockRejectedValue(
      new ApiError('validation', 'apiErrors.validation', '不行', 400),
    )
    void router.push('/notes')
    await flushPromises()
    await clickDocument('style-leave-save')
    await flushPromises()
    expect(document.body.textContent).toContain('保存失败，请重试，或选择放弃修改。')
    expect(router.currentRoute.value.path).toBe('/notes/styles')

    // 名称为空时提示原因且主按钮禁用，仍可放弃修改离开。
    await clickDocument('style-leave-cancel')
    await wrapper.get('[data-test="style-name-input"] input').setValue('')
    await flushPromises()
    void router.push('/notes')
    await flushPromises()
    expect(document.body.textContent).toContain('样式名称为空，无法保存。')
    expect(document.querySelector('[data-test="style-leave-save"]')?.hasAttribute('disabled')).toBe(
      true,
    )
    await clickDocument('style-leave-discard')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })

    // 无未保存修改时直接放行。
    await router.push('/notes/styles')
    await flushPromises()
    await router.push('/notes')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/notes')
    wrapper.unmount()
  })

  it('自动保存：名称非空后防抖创建，后续编辑走更新；名称清空暂停自动保存', async () => {
    vi.useFakeTimers()
    const { wrapper, stylesStore } = await mountView()
    const editor = wrapper.findComponent(StyleCssEditorStub)
    mocks.createStyle.mockResolvedValueOnce(styleFixture({ id: 9, name: '自定义', css: 'p{}' }))
    mocks.updateStyle.mockResolvedValueOnce(
      styleFixture({ id: 9, name: '自定义', css: 'p{top:0}' }),
    )

    await wrapper.get('[data-test="style-new"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('输入名称后自动创建')

    editor.vm.$emit('update:css', 'p{}')
    await setInput(wrapper, 'style-name-input', '自定义')
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('未保存')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    await flushPromises()
    expect(mocks.createStyle).toHaveBeenCalledWith({ name: '自定义', css: 'p{}' })
    expect(stylesStore.selectedId).toBe(9)
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('已保存')

    editor.vm.$emit('update:css', 'p{top:0}')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    await flushPromises()
    expect(mocks.updateStyle).toHaveBeenCalledWith(9, { name: '自定义', css: 'p{top:0}' })
    expect(mocks.createStyle).toHaveBeenCalledTimes(1)

    // 名称清空：暂停自动保存并保持未保存态，不发请求。
    mocks.updateStyle.mockClear()
    await setInput(wrapper, 'style-name-input', '')
    expect(wrapper.get('[data-test="style-save-status"]').text()).toContain('未保存')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS * 3)
    expect(mocks.updateStyle).not.toHaveBeenCalled()

    // 恢复合法名称后重新调度自动保存。
    await setInput(wrapper, 'style-name-input', '自定义')
    mocks.updateStyle.mockResolvedValueOnce(
      styleFixture({ id: 9, name: '自定义', css: 'p{margin:0}' }),
    )
    editor.vm.$emit('update:css', 'p{margin:0}')
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS)
    await flushPromises()
    expect(mocks.updateStyle).toHaveBeenCalledWith(9, { name: '自定义', css: 'p{margin:0}' })
    wrapper.unmount()
    vi.useRealTimers()
  })

  it('切换样式与新建前的保护：自动 flush 成功直接切换，未保存时弹窗并分别处理', async () => {
    mocks.listStyles.mockResolvedValue([
      styleFixture({ id: 1 }),
      styleFixture({ id: 2, name: '第二份' }),
    ])
    const { wrapper, stylesStore } = await mountView()

    // 无改动直接切换。
    await wrapper.get('[data-test="style-row-2"]').trigger('click')
    await flushPromises()
    expect(stylesStore.selectedId).toBe(2)

    // 有改动且自动 flush 成功 → 直接切换。
    await setInput(wrapper, 'style-name-input', '改名后切换')
    mocks.updateStyle.mockResolvedValueOnce(styleFixture({ id: 2, name: '改名后切换' }))
    await wrapper.get('[data-test="style-row-1"]').trigger('click')
    await flushPromises()
    expect(stylesStore.selectedId).toBe(1)

    // 自动 flush 失败 → 弹窗；取消后保持原样式，放弃后才切换。
    await setInput(wrapper, 'style-name-input', '改名失败')
    await wrapper.get('[data-test="style-row-2"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('切换样式前要保存修改吗？')
    await clickDocument('style-leave-cancel')
    await flushPromises()
    expect(stylesStore.selectedId).toBe(1)

    await wrapper.get('[data-test="style-row-2"]').trigger('click')
    await flushPromises()
    await clickDocument('style-leave-discard')
    await flushPromises()
    expect(stylesStore.selectedId).toBe(2)

    // 新建样式同样受保护：弹窗「保存并新建」。
    await setInput(wrapper, 'style-name-input', '新建前改动')
    await wrapper.get('[data-test="style-new"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('新建样式前要保存修改吗？')
    expect(document.body.textContent).toContain('保存并新建')
    await clickDocument('style-leave-cancel')
    await flushPromises()
    expect(wrapper.find('[data-test="style-row-draft"]').exists()).toBe(false)

    mocks.updateStyle.mockResolvedValueOnce(styleFixture({ id: 2, name: '新建前改动' }))
    await wrapper.get('[data-test="style-new"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="style-row-draft"]').exists()).toBe(true)

    // 同一份样式再次点击不重置草稿；切换不存在的样式回退为无选中态。
    const shell = wrapper.vm as unknown as { selectStyle: (id: number) => Promise<void> }
    await shell.selectStyle(2)
    await flushPromises()
    expect(stylesStore.selectedId).toBe(2)
    await shell.selectStyle(999)
    await flushPromises()
    expect(stylesStore.selectedId).toBeNull()
    expect(wrapper.find('[data-test="styles-placeholder"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('残留的未保存草稿在关闭浏览器页签时被 beforeunload 拦截，卸载后不再拦截', async () => {
    const { wrapper } = await mountView()
    await setInput(wrapper, 'style-name-input', '未保存')

    const blocked = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(blocked)
    expect(blocked.defaultPrevented).toBe(true)

    // 保存成功后不再拦截。
    mocks.updateStyle.mockResolvedValueOnce(styleFixture({ name: '未保存' }))
    await wrapper.get('[data-test="style-save"]').trigger('click')
    await flushPromises()
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    // 保存中即使脏也不拦截。
    await setInput(wrapper, 'style-name-input', '保存中')
    const pending = deferred<NoteStyle>()
    mocks.updateStyle.mockReturnValueOnce(pending.promise)
    void (wrapper.vm as unknown as { manualSave: () => Promise<void> }).manualSave()
    await flushPromises()
    const duringSaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(duringSaving)
    expect(duringSaving.defaultPrevented).toBe(false)
    pending.resolve(styleFixture({ name: '保存中' }))
    await flushPromises()

    wrapper.unmount()
    const afterUnmount = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(afterUnmount)
    expect(afterUnmount.defaultPrevented).toBe(false)
  })

  it('工具栏删除按钮：新建占位行与保存中禁用，点击确认后删除当前样式', async () => {
    const { wrapper, stylesStore } = await mountView()
    expect(wrapper.get('[data-test="style-delete"]').attributes('aria-label')).toBe('删除')
    expect(wrapper.get('[data-test="style-delete"]').attributes('disabled')).toBeUndefined()

    // 保存中禁用删除按钮，避免 DELETE 与在途 PATCH 竞态。
    const pending = deferred<NoteStyle>()
    mocks.updateStyle.mockReturnValueOnce(pending.promise)
    await setInput(wrapper, 'style-name-input', '改名中')
    void (wrapper.vm as unknown as { manualSave: () => Promise<void> }).manualSave()
    await flushPromises()
    expect(wrapper.get('[data-test="style-delete"]').attributes('disabled')).toBeDefined()
    pending.resolve(styleFixture({ name: '改名中' }))
    await flushPromises()
    expect(wrapper.get('[data-test="style-delete"]').attributes('disabled')).toBeUndefined()

    // 点击删除弹出确认，取消不删除；确认后删除并提示。
    await wrapper.get('[data-test="style-delete"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('删除样式“改名中”？')
    await clickDocument('style-confirm-cancel')
    expect(mocks.deleteStyle).not.toHaveBeenCalled()

    mocks.deleteStyle.mockResolvedValueOnce(undefined)
    await wrapper.get('[data-test="style-delete"]').trigger('click')
    await flushPromises()
    await clickDocument('style-confirm-submit')
    expect(useSnackbarState().state.message).toContain('已删除')
    expect(stylesStore.styles).toHaveLength(0)

    // 新建占位态不可删除。
    await wrapper.get('[data-test="style-new"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-delete"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="style-row-draft"]').text()).toContain('新建草稿')
    wrapper.unmount()
  })

  it('桌面端实时预览默认开启，可关闭并持久化偏好且保留面板 DOM', async () => {
    const { wrapper } = await mountView()
    expect(wrapper.get('.note-styles-editor-body').attributes('data-preview')).toBe('on')
    expect(wrapper.find('[data-test="style-preview-stub"]').exists()).toBe(true)

    const toggle = wrapper.get('[data-test="style-preview-toggle"]')
    expect(toggle.attributes('aria-label')).toBe('实时预览')
    expect(toggle.attributes('aria-pressed')).toBe('true')
    expect(toggle.attributes('title')).toBe('隐藏实时预览')
    expect(toggle.find('.mdi-eye-outline').exists()).toBe(true)

    await toggle.trigger('click')
    expect(wrapper.get('.note-styles-editor-body').attributes('data-preview')).toBe('off')
    const offToggle = wrapper.get('[data-test="style-preview-toggle"]')
    expect(offToggle.attributes('aria-pressed')).toBe('false')
    expect(offToggle.attributes('title')).toBe('显示实时预览')
    expect(offToggle.find('.mdi-eye-off-outline').exists()).toBe(true)
    expect(localStorage.getItem('daily-suite.note-styles.preview-visible')).toBe('0')
    expect(wrapper.findComponent(StyleCssEditorStub).exists()).toBe(true)
    expect(wrapper.findComponent(StylePreviewPanelStub).exists()).toBe(true)

    await offToggle.trigger('click')
    expect(wrapper.get('.note-styles-editor-body').attributes('data-preview')).toBe('on')
    expect(localStorage.getItem('daily-suite.note-styles.preview-visible')).toBe('1')
    wrapper.unmount()
  })

  it('预览开关读取存储偏好，存储异常或非法值回退默认开启', async () => {
    localStorage.setItem('daily-suite.note-styles.preview-visible', '0')
    const stored = await mountView()
    expect(stored.wrapper.get('.note-styles-editor-body').attributes('data-preview')).toBe('off')
    expect(
      stored.wrapper.get('[data-test="style-preview-toggle"]').attributes('aria-pressed'),
    ).toBe('false')
    stored.wrapper.unmount()

    localStorage.setItem('daily-suite.note-styles.preview-visible', '非法')
    const invalid = await mountView()
    expect(invalid.wrapper.get('.note-styles-editor-body').attributes('data-preview')).toBe('on')
    invalid.wrapper.unmount()

    const getItemSpy = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('存储不可用')
    })
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('存储不可用')
    })
    const broken = await mountView()
    expect(broken.wrapper.get('.note-styles-editor-body').attributes('data-preview')).toBe('on')
    await broken.wrapper.get('[data-test="style-preview-toggle"]').trigger('click')
    expect(broken.wrapper.get('.note-styles-editor-body').attributes('data-preview')).toBe('off')
    broken.wrapper.unmount()
    getItemSpy.mockRestore()
    setItemSpy.mockRestore()
  })

  it('容器宽度不足时显示分段切换并在预览段禁用编辑操作，编辑区卸载时停止观察', async () => {
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
    const { wrapper, stylesStore } = await mountView()
    const observer = MockResizeObserver.instances.at(-1)
    if (observer === undefined) {
      throw new Error('未创建 ResizeObserver')
    }
    expect(observer.observed).toBe(wrapper.get('.note-styles-editor').element)

    observer.emit([])
    observer.emit([{ contentRect: { width: 600 } }])
    await flushPromises()
    const tabs = wrapper.get('.note-styles-editor-tabs')
    expect(tabs.attributes('role')).toBe('group')
    expect(tabs.attributes('aria-label')).toBe('展示模式')
    expect(wrapper.get('[data-test="style-tab-edit"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-test="style-tab-preview"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('.note-styles-editor-body').attributes('data-editor-tab')).toBe('edit')
    expect(wrapper.get('[data-test="style-css-copy"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-test="style-tab-preview"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.note-styles-editor-body').attributes('data-editor-tab')).toBe('preview')
    expect(wrapper.get('[data-test="style-tab-edit"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('[data-test="style-tab-preview"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-test="style-css-copy"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="style-css-undo"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="style-css-redo"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-test="style-tab-edit"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="style-tab-edit"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-test="style-tab-preview"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('[data-test="style-css-copy"]').attributes('disabled')).toBeUndefined()

    // 编辑区卸载（无样式选中）时停止观察并回到默认宽容器态。
    stylesStore.styles = []
    stylesStore.select(null)
    await flushPromises()
    expect(observer.disconnected).toBe(true)
    expect(wrapper.find('[data-test="styles-placeholder"]').exists()).toBe(true)
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('缺少 ResizeObserver 时按宽容器处理', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { wrapper } = await mountView()
    expect(wrapper.get('.note-styles-editor-body').attributes('data-editor-tab')).toBe('edit')
    expect(wrapper.get('[data-test="style-css-copy"]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
    vi.unstubAllGlobals()
  })
})
