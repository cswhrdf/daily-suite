import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VDialog } from 'vuetify/components'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'
import type { NoteStyle } from '@/api/styles'
import StylePickerDialog from '@/components/notes/StylePickerDialog.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useNotesStore } from '@/stores/notes'
import { useStylesStore } from '@/stores/styles'

import { toNoteDetail } from '../fixtures/entities'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/StylePickerDialog')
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
  listFolders: vi.fn(),
  updateNote: vi.fn(),
  updateFolder: vi.fn(),
}))

vi.mock('@/api/styles', () => ({
  listStyles: mocks.listStyles,
  createStyle: vi.fn(),
  updateStyle: vi.fn(),
  deleteStyle: vi.fn(),
  setStyleGlobal: vi.fn(),
}))
vi.mock('@/api/notes', () => ({
  update: mocks.updateNote,
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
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
  update: mocks.updateFolder,
  create: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}))

function apiError(message: string): ApiError {
  return new ApiError('network', 'apiErrors.network', message, null)
}

function styleFixture(overrides: Partial<NoteStyle> = {}): NoteStyle {
  return {
    id: 1,
    name: '论文排版',
    css: '.paper{}',
    is_global: false,
    updated_at: '2026-12-03T08:00:00Z',
    ...overrides,
  }
}

function folderFixture(overrides: Partial<Folder> = {}): Folder {
  return {
    id: 10,
    parent_id: null,
    name: '工作',
    position: 0,
    created_at: '2026-11-20T08:00:00Z',
    updated_at: '2026-11-20T08:00:00Z',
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

interface DialogProps {
  currentStyleIds?: number[]
  modelValue?: boolean
  parentFolderId?: number | null
  scopeName?: string
  scopeType?: 'folder' | 'note'
  targetId?: number | null
}

interface Mounted {
  wrapper: VueWrapper
  stylesStore: ReturnType<typeof useStylesStore>
  notesStore: ReturnType<typeof useNotesStore>
}

interface Seeds {
  folders?: Folder[]
  styles?: NoteStyle[]
  notes?: Note[]
  skipPreload?: boolean
}

async function mountDialog(props: DialogProps = {}, seeds: Seeds = {}): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const stylesStore = useStylesStore(pinia)
  const notesStore = useNotesStore(pinia)
  if (!seeds.skipPreload) {
    stylesStore.styles = [...(seeds.styles ?? [styleFixture()])]
    stylesStore.listRequest.status = 'success'
    stylesStore.listRequest.lastLoadedAt = Date.now()
    notesStore.folders = [...(seeds.folders ?? [])]
    notesStore.foldersRequest.status = 'success'
    notesStore.foldersRequest.lastLoadedAt = Date.now()
  }
  const notes = seeds.notes ?? [noteFixture()]
  notesStore.itemsById = Object.fromEntries(notes.map((note) => [String(note.id), note]))
  notesStore.ids = notes.map((note) => String(note.id))
  const wrapper = mount(StylePickerDialog, {
    attachTo: document.body,
    global: { plugins: [pinia] },
    props: {
      modelValue: true,
      scopeName: '测试笔记',
      scopeType: 'note',
      targetId: 1,
      currentStyleIds: [],
      parentFolderId: null,
      ...props,
    },
  })
  await flushPromises()
  return { wrapper, stylesStore, notesStore }
}

function checkbox(id: number): HTMLInputElement {
  const element = document.querySelector(`[data-test="style-picker-check-${String(id)}"]`)
  if (!(element instanceof HTMLInputElement)) {
    throw new Error(`找不到样式选项：${String(id)}`)
  }
  return element
}

async function clickDocument(testId: string): Promise<void> {
  const element = document.querySelector(`[data-test="${testId}"]`)
  if (!(element instanceof HTMLElement)) {
    throw new Error(`找不到元素：${testId}`)
  }
  element.click()
  await flushPromises()
}

beforeEach(() => {
  display.smAndDown = false
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listStyles.mockResolvedValue([styleFixture()])
  mocks.listFolders.mockResolvedValue([])
  useSnackbarState().dismiss()
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('StylePickerDialog', () => {
  it('展示最近祖先文件夹继承区，本层勾选后切换为已被本层覆盖', async () => {
    const styles = [
      styleFixture({ id: 1, name: '全局样式', is_global: true }),
      styleFixture({ id: 2, name: '父级样式' }),
      styleFixture({ id: 3, name: '子级样式' }),
    ]
    const folders = [
      folderFixture({ id: 10, name: '工作', style_ids: [2] }),
      folderFixture({ id: 20, parent_id: 10, name: '项目', style_ids: [3] }),
    ]
    const { wrapper } = await mountDialog(
      { parentFolderId: 20, scopeName: '工作', currentStyleIds: [] },
      { styles, folders },
    )

    expect(document.body.textContent).toContain('样式设置 · 笔记“工作”')
    const inherited = document.querySelector('[data-test="style-picker-inherited"]')
    expect(inherited?.textContent).toContain('继承自文件夹“项目”')
    expect(inherited?.textContent).toContain('子级样式')
    expect(inherited?.textContent).not.toContain('父级样式')
    expect(document.querySelector('[data-test="style-picker-effective"]')?.textContent).toContain(
      '文件夹“项目”',
    )
    expect(document.querySelector('[data-test="style-picker-fallback"]')?.textContent).toContain(
      '继承自文件夹“项目”（1 份）',
    )
    const inheritedCheckbox = document.querySelector<HTMLInputElement>(
      '[data-test="style-picker-inherited-3"] input',
    )
    expect(inheritedCheckbox?.disabled).toBe(true)
    expect(inheritedCheckbox?.checked).toBe(true)
    expect(document.querySelector('[data-test="style-picker-count"]')?.textContent).toContain('0')
    expect(
      document.querySelector('[data-test="style-picker-apply"]')?.hasAttribute('disabled'),
    ).toBe(true)
    expect(
      document.querySelector('[data-test="style-picker-clear"]')?.hasAttribute('disabled'),
    ).toBe(true)

    checkbox(1).click()
    await flushPromises()
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '已被本层覆盖',
    )
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '已被本层覆盖（只读）',
    )
    expect(document.querySelector('[data-test="style-picker-effective"]')?.textContent).toContain(
      '本层（已选 1 份）',
    )
    expect(document.querySelector('[data-test="style-picker-count"]')?.textContent).toContain('1')
    expect(
      document.querySelector('[data-test="style-picker-apply"]')?.hasAttribute('disabled'),
    ).toBe(false)

    checkbox(1).click()
    await flushPromises()
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '当前生效（只读，随上层变化）',
    )
    expect(document.querySelector('[data-test="style-picker-effective"]')?.textContent).toContain(
      '继承自文件夹“项目”',
    )
    wrapper.unmount()
  })

  it('无祖先绑定时回退全局绑定，全部缺失时不渲染继承区', async () => {
    const styles = [
      styleFixture({ id: 1, name: '全局一', is_global: true }),
      styleFixture({ id: 2, name: '全局二', is_global: true }),
    ]
    const global = await mountDialog({ parentFolderId: null }, { styles })
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '继承自全局',
    )
    expect(document.querySelector('[data-test="style-picker-effective"]')?.textContent).toContain(
      '继承自全局（2 份）',
    )
    expect(checkbox(1).checked).toBe(false)
    global.wrapper.unmount()

    const none = await mountDialog(
      { parentFolderId: null, scopeType: 'folder', scopeName: '归档', targetId: 5 },
      { styles: [styleFixture({ is_global: false })] },
    )
    expect(document.body.textContent).toContain('样式设置 · 文件夹“归档”')
    expect(document.querySelector('[data-test="style-picker-inherited"]')).toBeNull()
    expect(document.querySelector('[data-test="style-picker-effective"]')?.textContent).toContain(
      '当前生效：无（0 份）',
    )
    expect(document.querySelector('[data-test="style-picker-fallback"]')?.textContent).toContain(
      '清除后回退：无（0 份）',
    )
    none.wrapper.unmount()

    // 祖先文件夹绑定指向已不存在样式时跳过该层并回退全局。
    const missingStyle = await mountDialog(
      { parentFolderId: 30 },
      {
        styles: [styleFixture({ id: 2, is_global: true, name: '全局兜底' })],
        folders: [folderFixture({ id: 30, style_ids: [999] })],
      },
    )
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '继承自全局',
    )
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '全局兜底',
    )
    missingStyle.wrapper.unmount()

    // 父文件夹缺失与父链成环都能安全终止。
    const missingFolder = await mountDialog(
      { parentFolderId: 404 },
      { styles: [styleFixture({ id: 2, is_global: true })] },
    )
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '继承自全局',
    )
    missingFolder.wrapper.unmount()

    const cyclic = await mountDialog(
      { parentFolderId: 40 },
      {
        styles: [styleFixture({ id: 2, is_global: true })],
        folders: [
          folderFixture({ id: 40, parent_id: 41 }),
          folderFixture({ id: 41, parent_id: 40 }),
        ],
      },
    )
    expect(document.querySelector('[data-test="style-picker-inherited"]')?.textContent).toContain(
      '继承自全局',
    )
    cyclic.wrapper.unmount()
  })

  it('笔记作用域应用多选样式并关闭对话框', async () => {
    mocks.updateNote.mockResolvedValueOnce({
      ...toNoteDetail(noteFixture()),
      style_ids: [2, 1],
    })
    const { wrapper } = await mountDialog(
      { currentStyleIds: [1] },
      {
        styles: [styleFixture({ id: 1, name: '样式一' }), styleFixture({ id: 2, name: '样式二' })],
        notes: [noteFixture({ id: 1 })],
      },
    )

    // 已勾选的样式带当前绑定标签，未改动的「应用」禁用。
    expect(document.body.textContent).toContain('当前绑定')
    expect(
      document.querySelector('[data-test="style-picker-apply"]')?.hasAttribute('disabled'),
    ).toBe(true)
    expect(
      document.querySelector('[data-test="style-picker-clear"]')?.hasAttribute('disabled'),
    ).toBe(false)

    checkbox(2).click()
    await flushPromises()
    await clickDocument('style-picker-apply')
    expect(mocks.updateNote).toHaveBeenCalledWith(1, { style_ids: [1, 2] })
    expect(useSnackbarState().state.message).toContain('已应用到笔记“测试笔记”')
    expect(wrapper.emitted('applied')).toEqual([[[1, 2]]])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('取消全部勾选后可直接应用清空本层绑定', async () => {
    mocks.updateNote.mockResolvedValueOnce({
      ...toNoteDetail(noteFixture({ id: 1 })),
      style_ids: [],
    })
    const { wrapper } = await mountDialog(
      { currentStyleIds: [1] },
      {
        styles: [styleFixture({ id: 1, name: '样式一' }), styleFixture({ id: 2, name: '样式二' })],
        notes: [noteFixture({ id: 1 })],
      },
    )

    checkbox(1).click()
    await flushPromises()
    expect(
      document.querySelector('[data-test="style-picker-apply"]')?.hasAttribute('disabled'),
    ).toBe(false)
    expect(document.querySelector('[data-test="style-picker-count"]')?.textContent).toContain('0')

    await clickDocument('style-picker-apply')
    expect(mocks.updateNote).toHaveBeenCalledWith(1, { style_ids: [] })
    expect(useSnackbarState().state.message).toContain('已清除笔记“测试笔记”的样式绑定')
    expect(wrapper.emitted('applied')).toEqual([[[]]])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('文件夹作用域清除样式并提示回退来源', async () => {
    mocks.updateFolder.mockResolvedValueOnce({ ...folderFixture(), style_ids: [] })
    const { wrapper } = await mountDialog(
      {
        scopeType: 'folder',
        targetId: 10,
        scopeName: '工作',
        currentStyleIds: [1],
        parentFolderId: 11,
      },
      {
        styles: [styleFixture({ id: 1, name: '样式一' })],
        folders: [
          folderFixture({ id: 10, name: '工作', parent_id: 11, style_ids: [1] }),
          folderFixture({ id: 11, name: '上级', style_ids: [1] }),
        ],
      },
    )

    await clickDocument('style-picker-clear')
    expect(mocks.updateFolder).toHaveBeenCalledWith(10, { style_ids: [] })
    expect(useSnackbarState().state.message).toContain('已清除文件夹“工作”的样式绑定')
    expect(useSnackbarState().state.message).toContain('继承自文件夹“上级”')
    expect(wrapper.emitted('applied')).toEqual([[[]]])
    wrapper.unmount()
  })

  it('应用返回空结果、缺少目标与失败时保留对话框并回滚勾选', async () => {
    const { wrapper, notesStore } = await mountDialog(
      { currentStyleIds: [] },
      {
        styles: [styleFixture({ id: 1, name: '样式一' }), styleFixture({ id: 2, name: '样式二' })],
      },
    )

    checkbox(1).click()
    await flushPromises()
    const updateSpy = vi.spyOn(notesStore, 'update').mockResolvedValueOnce(undefined)
    await clickDocument('style-picker-apply')
    expect(updateSpy).toHaveBeenCalledOnce()
    expect(wrapper.emitted('applied')).toBeUndefined()
    updateSpy.mockRestore()

    mocks.updateNote.mockRejectedValueOnce(apiError('保存失败'))
    checkbox(2).click()
    await flushPromises()
    await clickDocument('style-picker-apply')
    expect(document.querySelector('[data-test="style-picker-apply-error"]')?.textContent).toContain(
      '保存失败',
    )
    expect(checkbox(1).checked).toBe(false)
    expect(useSnackbarState().state.message).toContain('保存失败')
    wrapper.unmount()

    // 缺少目标主键时不发请求。
    mocks.updateNote.mockClear()
    const noTarget = await mountDialog(
      { targetId: null, currentStyleIds: [] },
      { styles: [styleFixture({ id: 1 })] },
    )
    checkbox(1).click()
    await flushPromises()
    await clickDocument('style-picker-apply')
    expect(mocks.updateNote).not.toHaveBeenCalled()
    noTarget.wrapper.unmount()
  })

  it('应用进行中禁用勾选并忽略重复点击，关闭与管理事件正确抛出', async () => {
    const empty = await mountDialog({}, { styles: [] })
    const emptyVm = empty.wrapper.vm as unknown as { clear: () => Promise<void> }
    await emptyVm.clear()
    empty.wrapper.unmount()

    // 文件夹更新返回空结果时同样直接返回。
    const folderEmpty = await mountDialog(
      { scopeType: 'folder', targetId: 10, scopeName: '工作', currentStyleIds: [1] },
      { styles: [styleFixture({ id: 1 })], folders: [folderFixture({ id: 10, style_ids: [1] })] },
    )
    const folderStoreSpy = vi
      .spyOn(useNotesStore(), 'updateFolder')
      .mockResolvedValueOnce(undefined)
    await clickDocument('style-picker-clear')
    expect(folderStoreSpy).toHaveBeenCalledWith(10, { style_ids: [] })
    folderEmpty.wrapper.unmount()

    let resolveUpdate: ((value: unknown) => void) | undefined
    mocks.updateNote.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveUpdate = resolve
      }),
    )
    const { wrapper } = await mountDialog(
      { currentStyleIds: [] },
      { styles: [styleFixture({ id: 1 }), styleFixture({ id: 2 })] },
    )

    checkbox(1).click()
    await flushPromises()
    await clickDocument('style-picker-apply')
    expect(checkbox(2).disabled).toBe(true)
    const vm = wrapper.vm as unknown as { toggle: (id: number) => void; apply: () => Promise<void> }
    vm.toggle(2)
    expect(checkbox(2).checked).toBe(false)
    await vm.apply()
    expect(mocks.updateNote).toHaveBeenCalledTimes(1)
    resolveUpdate?.({ ...toNoteDetail(noteFixture()), style_ids: [1] })
    await flushPromises()
    wrapper.unmount()

    const manage = await mountDialog()
    await clickDocument('style-picker-manage')
    expect(manage.wrapper.emitted('manage')).toHaveLength(1)
    expect(manage.wrapper.emitted('update:modelValue')).toEqual([[false]])
    manage.wrapper.unmount()

    const close = await mountDialog()
    await clickDocument('style-picker-close')
    expect(close.wrapper.emitted('update:modelValue')).toEqual([[false]])
    close.wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(close.wrapper.emitted('update:modelValue')).toEqual([[false], [false]])
    close.wrapper.unmount()
  })

  it('样式列表为空时展示空态并可跳转新建，取消按钮关闭对话框', async () => {
    const { wrapper } = await mountDialog({}, { styles: [] })
    expect(document.querySelector('[data-test="style-picker-empty"]')?.textContent).toContain(
      '还没有样式模板',
    )
    await clickDocument('style-picker-create-empty')
    expect(wrapper.emitted('manage')).toHaveLength(1)
    wrapper.unmount()

    const second = await mountDialog({}, { styles: [] })
    await clickDocument('style-picker-create')
    expect(second.wrapper.emitted('manage')).toHaveLength(1)
    second.wrapper.unmount()

    const third = await mountDialog()
    await clickDocument('style-picker-cancel')
    expect(third.wrapper.emitted('update:modelValue')).toEqual([[false]])
    third.wrapper.unmount()
  })

  it('首次需要加载时调用接口，失败显示内联错误并可重试，缺少文件夹目录时安全降级', async () => {
    mocks.listStyles.mockRejectedValueOnce(apiError('样式加载失败'))
    const { wrapper, stylesStore } = await mountDialog({}, { skipPreload: true })
    expect(document.querySelector('[data-test="style-picker-load-error"]')?.textContent).toContain(
      '样式加载失败',
    )

    mocks.listStyles.mockResolvedValueOnce([styleFixture()])
    mocks.listFolders.mockRejectedValueOnce(apiError('文件夹失败'))
    const retry = document.querySelector('[data-test="style-picker-load-error"] button')
    if (!(retry instanceof HTMLButtonElement)) {
      throw new Error('缺少样式加载重试按钮')
    }
    retry.click()
    await flushPromises()
    expect(document.querySelector('[data-test="style-picker-option-1"]')).not.toBeNull()
    expect(stylesStore.styles).toHaveLength(1)

    // 已加载后再次打开不重复请求列表。
    mocks.listStyles.mockClear()
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true, targetId: 2 })
    await flushPromises()
    expect(mocks.listStyles).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('移动端使用全屏对话框，关闭态不触发表单初始化', async () => {
    display.smAndDown = true
    const closed = await mountDialog({ modelValue: false }, { skipPreload: true })
    expect(mocks.listStyles).not.toHaveBeenCalled()
    expect(document.querySelector('[data-test="style-picker-clear"]')).toBeNull()
    closed.wrapper.unmount()

    display.smAndDown = false
    const desktop = await mountDialog()
    expect(document.body.querySelector('.v-card')?.className).toContain('rounded-lg')
    desktop.wrapper.unmount()

    display.smAndDown = true
    const mobile = await mountDialog()
    expect(document.body.querySelector('.v-card')?.className).toContain('rounded-0')
    mobile.wrapper.unmount()
  })
})
