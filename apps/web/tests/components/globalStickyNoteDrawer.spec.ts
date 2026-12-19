import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VNavigationDrawer, VVirtualScroll } from 'vuetify/components'

import { ApiError } from '@/api/errors'
import type { StickyNote, StickyNotePage } from '@/api/stickyNotes'
import GlobalStickyNoteDrawer from '@/components/global/GlobalStickyNoteDrawer.vue'
import AppEmptyState from '@/components/shared/AppEmptyState.vue'
import AppErrorState from '@/components/shared/AppErrorState.vue'
import ConvertStickyNoteDialog from '@/components/sticky-notes/ConvertStickyNoteDialog.vue'
import StickyNoteDrawerItem from '@/components/sticky-notes/StickyNoteDrawerItem.vue'
import StickyNoteEditDialog from '@/components/sticky-notes/StickyNoteEditDialog.vue'
import StickyNoteQuickAdd from '@/components/sticky-notes/StickyNoteQuickAdd.vue'
import StickyNoteToolbar from '@/components/sticky-notes/StickyNoteToolbar.vue'
import TagManageDialog from '@/components/tags/TagManageDialog.vue'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useStickyNotesStore } from '@/stores/stickyNotes'
import { useTagsStore } from '@/stores/tags'
import { useUiStore, type StickyNoteIntent } from '@/stores/ui'

import { copyStickyNoteFixtures, tagFixtures } from '../fixtures/entities'
import { at, required } from '../utils/data'
import { PlainVirtualScrollStub } from '../utils/stubs'
beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('components/GlobalStickyNoteDrawer')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listPage: vi.fn(),
  listNext: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  reorder: vi.fn(),
  convertToTodo: vi.fn(),
  listTags: vi.fn(),
  resetQuickAdd: vi.fn(),
  focusQuickAdd: vi.fn(),
  observe: vi.fn(),
  disconnect: vi.fn(),
  captureResize: vi.fn(),
  smAndDown: false,
}))

vi.mock('@/api/stickyNotes', () => ({
  list: mocks.list,
  listPage: mocks.listPage,
  listNext: mocks.listNext,
  create: mocks.create,
  update: mocks.update,
  remove: mocks.remove,
  reorder: mocks.reorder,
  convertToTodo: mocks.convertToTodo,
}))

vi.mock('@/api/tags', () => ({
  list: mocks.listTags,
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({ smAndDown: mocks.smAndDown }),
  }
})

const QuickAddStub = defineComponent({
  name: 'StickyNoteQuickAdd',
  emits: ['submit'],
  setup(_, { expose }) {
    expose({ reset: mocks.resetQuickAdd, focusTitle: mocks.focusQuickAdd })
    return () => h('div', { 'data-test': 'quick-add-stub' })
  },
})

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function stickyPage(results: StickyNote[]): StickyNotePage {
  return { count: results.length, next: null, previous: null, results }
}

interface MountedDrawer {
  wrapper: ReturnType<typeof mount>
  store: ReturnType<typeof useStickyNotesStore>
  tagsStore: ReturnType<typeof useTagsStore>
  uiStore: ReturnType<typeof useUiStore>
  router: Router
}

async function mountDrawer(options?: {
  open?: boolean
  intent?: StickyNoteIntent
  pinia?: Pinia
}): Promise<MountedDrawer> {
  const pinia = options?.pinia ?? createPinia()
  setActivePinia(pinia)
  const store = useStickyNotesStore()
  const tagsStore = useTagsStore()
  const uiStore = useUiStore()
  if (options?.open === true) {
    uiStore.openStickyNotes(options.intent)
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/todos', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  await router.isReady()
  const wrapper = mount(GlobalStickyNoteDrawer, {
    global: {
      plugins: [pinia, router],
      renderStubDefaultSlot: true,
      stubs: {
        VNavigationDrawer: true,
        StickyNoteQuickAdd: QuickAddStub,
        StickyNoteToolbar: true,
        StickyNoteEditDialog: true,
        ConvertStickyNoteDialog: true,
        TagManageDialog: true,
      },
    },
  })
  await flushPromises()
  return { wrapper, store, tagsStore, uiStore, router }
}

function storedNote(store: ReturnType<typeof useStickyNotesStore>, id: number): StickyNote {
  return required(store.byId(id), `便签 ${String(id)}`)
}

function setScrollMetrics(target: HTMLElement): void {
  Object.defineProperties(target, {
    scrollTop: { configurable: true, value: 0, writable: true },
    clientHeight: { configurable: true, value: 200 },
    scrollHeight: { configurable: true, value: 1000 },
  })
}

beforeEach(() => {
  for (const mock of [
    mocks.list,
    mocks.listPage,
    mocks.listNext,
    mocks.create,
    mocks.update,
    mocks.remove,
    mocks.reorder,
    mocks.convertToTodo,
    mocks.listTags,
    mocks.resetQuickAdd,
    mocks.focusQuickAdd,
    mocks.observe,
    mocks.disconnect,
    mocks.captureResize,
  ]) {
    mock.mockReset()
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        mocks.captureResize(callback)
      }

      observe(element: Element): void {
        mocks.observe(element)
      }

      disconnect(): void {
        mocks.disconnect()
      }

      unobserve(): void {
        // 测试桩无需真实取消观察，保留空实现以满足接口形状。
      }
    },
  )
  mocks.smAndDown = false
  mocks.list.mockResolvedValue(copyStickyNoteFixtures())
  mocks.listPage.mockResolvedValue(stickyPage(copyStickyNoteFixtures()))
  mocks.listTags.mockResolvedValue(tagFixtures.map((tag) => ({ ...tag })))
  mocks.reorder.mockResolvedValue(undefined)
  useSnackbarState().dismiss()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('GlobalStickyNoteDrawer', () => {
  it('只在打开时惰性加载便签与标签，关闭动作同步全局状态', async () => {
    const { wrapper, uiStore } = await mountDrawer()
    expect(mocks.listPage).not.toHaveBeenCalled()
    expect(mocks.listTags).not.toHaveBeenCalled()

    uiStore.openStickyNotes()
    await flushPromises()
    expect(mocks.listPage).toHaveBeenCalledTimes(1)
    expect(mocks.listTags).toHaveBeenCalledTimes(1)
    const notes = wrapper
      .findAllComponents(StickyNoteDrawerItem)
      .map((item) => item.props('note') as StickyNote)
    expect(notes.map((note) => note.id)).toEqual([1, 2])
    expect(wrapper.findComponent(StickyNoteToolbar).props('count')).toBe(3)
    expect(wrapper.findComponent(StickyNoteToolbar).props('archivedCount')).toBe(1)

    await wrapper.find('[data-test="sticky-note-drawer-close"]').trigger('click')
    expect(uiStore.stickyNoteDrawerOpen).toBe(false)
    wrapper.unmount()
  })

  it('再次打开抽屉不重复加载，标签加载中跳过请求', async () => {
    const { wrapper, uiStore, tagsStore } = await mountDrawer({ open: true })
    await flushPromises()
    mocks.listPage.mockClear()
    mocks.listTags.mockClear()

    uiStore.closeStickyNotes()
    await nextTick()
    uiStore.openStickyNotes()
    await flushPromises()
    expect(mocks.listPage).not.toHaveBeenCalled()
    expect(mocks.listTags).not.toHaveBeenCalled()

    tagsStore.itemsById = {}
    tagsStore.ids = []
    tagsStore.listRequest.status = 'loading'
    uiStore.closeStickyNotes()
    await nextTick()
    uiStore.openStickyNotes()
    await flushPromises()
    expect(mocks.listTags).not.toHaveBeenCalled()

    uiStore.closeStickyNotes()
    await nextTick()
    uiStore.openStickyNotes()
    await flushPromises()
    expect(mocks.listTags).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('创建返回空值不提示成功，工具栏置顶偏好转发到筛选', async () => {
    const { wrapper, store } = await mountDrawer({ open: true })
    await flushPromises()
    store.mutationPendingIds.add('create')

    wrapper.findComponent(QuickAddStub).vm.$emit('submit', {
      title: '被拦截的便签',
      content: '',
      color: '#F3F0ED',
      tag_ids: [],
    })
    await flushPromises()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(useSnackbarState().state.message).not.toContain('便签已保存')
    store.mutationPendingIds.delete('create')

    wrapper.findComponent(StickyNoteToolbar).vm.$emit('update:pinned-first', true)
    await flushPromises()
    expect(mocks.listPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ ordering: '-is_pinned,position' }),
    )
    wrapper.unmount()
  })

  it('首次请求期间显示骨架，后台刷新保留当前卡片', async () => {
    const request = deferred<StickyNotePage>()
    mocks.listPage.mockReturnValueOnce(request.promise)
    const { wrapper, store } = await mountDrawer({ open: true })
    expect(wrapper.find('[data-test="sticky-notes-loading"]').exists()).toBe(true)
    expect(wrapper.findComponent(AppEmptyState).exists()).toBe(false)
    expect(wrapper.findComponent(AppErrorState).exists()).toBe(false)
    expect(wrapper.findComponent(VVirtualScroll).exists()).toBe(false)
    request.resolve(stickyPage(copyStickyNoteFixtures()))
    await flushPromises()
    expect(wrapper.findAllComponents(StickyNoteDrawerItem)).toHaveLength(2)
    expect(wrapper.find('[data-test="sticky-notes-loading"]').exists()).toBe(false)

    const refresh = deferred<StickyNotePage>()
    mocks.listPage.mockReturnValueOnce(refresh.promise)
    const loading = store.fetchList()
    await nextTick()
    expect(store.listRequest.status).toBe('refreshing')
    expect(wrapper.find('[data-test="sticky-notes-refreshing"]').exists()).toBe(true)
    expect(wrapper.findAllComponents(StickyNoteDrawerItem)).toHaveLength(2)
    refresh.resolve(stickyPage(copyStickyNoteFixtures()))
    await loading
    await nextTick()
    expect(wrapper.find('[data-test="sticky-notes-refreshing"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('后台刷新失败保留卡片并显示内联错误，重试后恢复', async () => {
    const { wrapper, store } = await mountDrawer({ open: true })
    mocks.listPage.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '刷新失败', null),
    )

    await store.fetchList().catch(() => undefined)
    await flushPromises()
    expect(wrapper.findAllComponents(StickyNoteDrawerItem)).toHaveLength(2)
    expect(wrapper.findComponent(AppErrorState).exists()).toBe(false)
    expect(wrapper.text()).toContain('刷新失败')

    const retry = wrapper
      .findAll('.v-alert button')
      .find((button) => button.text().includes('重试'))
    await retry?.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('刷新失败')
    expect(wrapper.findAllComponents(StickyNoteDrawerItem)).toHaveLength(2)
    wrapper.unmount()
  })

  it('上下移动失败恢复原顺序并显示回滚提示', async () => {
    const { wrapper, store } = await mountDrawer({ open: true })
    mocks.reorder.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '排序失败', null),
    )

    wrapper.findAllComponents(StickyNoteDrawerItem)[1]?.vm.$emit('move', 2, -1)
    await flushPromises()

    expect(store.visible.map((note) => note.id)).toEqual([1, 2])
    expect(useSnackbarState().state.message).toContain('排序失败')
    wrapper.unmount()
  })

  it('快速新建成功后重置并停留抽屉，重复提交只调用一次', async () => {
    const { wrapper, uiStore } = await mountDrawer({ open: true })
    const request = deferred<StickyNote>()
    mocks.create.mockReturnValue(request.promise)
    const input = { title: '新便签', content: '正文', color: '#FFF0D9' as const, tag_ids: [1] }
    const quickAdd = wrapper.findComponent(StickyNoteQuickAdd)

    quickAdd.vm.$emit('submit', input)
    quickAdd.vm.$emit('submit', input)
    await nextTick()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    request.resolve({ ...at(copyStickyNoteFixtures(), 0), id: 4 })
    await flushPromises()

    expect(mocks.resetQuickAdd).toHaveBeenCalledTimes(1)
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    expect(useSnackbarState().state.message).toBe('便签已保存。')
    wrapper.unmount()
  })

  it('创建与保存失败保留对话框内容并显示回滚提示', async () => {
    const { wrapper, store } = await mountDrawer({ open: true })
    const input = { title: '新便签', content: '正文', color: '#FFF0D9' as const, tag_ids: [] }
    mocks.create.mockRejectedValueOnce(new ApiError('server', 'apiErrors.server', '创建失败', 500))
    wrapper.findComponent(StickyNoteQuickAdd).vm.$emit('submit', input)
    await flushPromises()
    expect(mocks.resetQuickAdd).not.toHaveBeenCalled()
    expect(useSnackbarState().state.message).toContain('创建失败')

    wrapper.findComponent(StickyNoteDrawerItem).vm.$emit('edit', storedNote(store, 1))
    await nextTick()
    mocks.update.mockRejectedValueOnce(
      new ApiError('validation', 'apiErrors.validation', '保存失败', 400),
    )
    wrapper.findComponent(StickyNoteEditDialog).vm.$emit('save', 1, input)
    await flushPromises()
    expect(wrapper.findComponent(StickyNoteEditDialog).props('modelValue')).toBe(true)
    expect(useSnackbarState().state.message).toContain('保存失败')
    wrapper.unmount()
  })

  it('编辑保存、置顶、归档、恢复和上下移动均进入 Store', async () => {
    const { wrapper, store } = await mountDrawer({ open: true })
    const notes = copyStickyNoteFixtures()
    mocks.update.mockImplementation((id: number, patch: Partial<StickyNote>) =>
      Promise.resolve({
        ...required(
          notes.find((note) => note.id === id),
          '便签',
        ),
        ...patch,
      }),
    )
    const items = wrapper.findAllComponents(StickyNoteDrawerItem)
    items[0]?.vm.$emit('edit', storedNote(store, 1))
    await nextTick()
    expect(wrapper.findComponent(StickyNoteEditDialog).props('modelValue')).toBe(true)

    const saved = { ...storedNote(store, 1), title: '已修改' }
    mocks.update.mockResolvedValueOnce(saved)
    wrapper.findComponent(StickyNoteEditDialog).vm.$emit('save', 1, {
      title: saved.title,
      content: saved.content,
      color: saved.color,
      tag_ids: [1],
    })
    await flushPromises()
    expect(store.editingId).toBeNull()
    expect(wrapper.findComponent(StickyNoteEditDialog).exists()).toBe(false)

    const currentItems = wrapper.findAllComponents(StickyNoteDrawerItem)
    currentItems[0]?.vm.$emit('togglePin', storedNote(store, 1))
    currentItems[1]?.vm.$emit('archive', storedNote(store, 2))
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(1, { is_pinned: false })
    expect(mocks.update).toHaveBeenCalledWith(2, { is_archived: true })

    store.upsertMany([{ ...storedNote(store, 3), is_archived: true }])
    wrapper.findComponent(StickyNoteToolbar).vm.$emit('update:archived', true)
    await flushPromises()
    const archivedItem = wrapper.findComponent(StickyNoteDrawerItem)
    archivedItem.vm.$emit('restore', storedNote(store, 3))
    await flushPromises()
    expect(mocks.update).toHaveBeenCalledWith(3, { is_archived: false })

    wrapper.findComponent(StickyNoteToolbar).vm.$emit('update:archived', false)
    await flushPromises()
    wrapper.findAllComponents(StickyNoteDrawerItem)[1]?.vm.$emit('move', 2, -1)
    await flushPromises()
    expect(mocks.reorder).toHaveBeenCalledWith([2, 1])
    wrapper.unmount()
  })

  it('筛选事件同步 Store，清除筛选恢复默认且不在本地改其他 Store', async () => {
    const { wrapper, store, tagsStore } = await mountDrawer({ open: true })
    const toolbar = wrapper.findComponent(StickyNoteToolbar)

    toolbar.vm.$emit('update:search', '采购')
    await flushPromises()
    expect(store.filters.search).toBe('采购')
    expect(mocks.listPage).toHaveBeenLastCalledWith({
      tag: null,
      search: '',
      is_archived: false,
      ordering: '-is_pinned,position',
    })
    toolbar.vm.$emit('update:selectedTag', 1)
    toolbar.vm.$emit('update:pinnedFirst', false)
    await flushPromises()
    expect(store.filters).toMatchObject({ tag: 1, ordering: 'position' })
    toolbar.vm.$emit('update:archived', true)
    await flushPromises()
    expect(store.filters.is_archived).toBe(true)
    toolbar.vm.$emit('clear')
    await flushPromises()
    expect(store.filters).toEqual({
      tag: null,
      search: '',
      is_archived: false,
      ordering: '-is_pinned,position',
    })
    expect(tagsStore.ordered.map((tag) => tag.id)).toEqual([1, 2])
    wrapper.unmount()
  })

  it('搜索意图预填筛选并重新请求，快速新建意图聚焦标题', async () => {
    const { wrapper, store, uiStore } = await mountDrawer({
      open: true,
      intent: { focusQuickAdd: true, search: '  维修  ' },
    })

    expect(mocks.focusQuickAdd).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent(StickyNoteToolbar).props('search')).toBe('维修')
    expect(store.filters.search).toBe('维修')
    expect(uiStore.stickyNoteIntent).toBeNull()
    expect(mocks.listPage).toHaveBeenCalledWith({
      tag: null,
      search: '',
      is_archived: false,
      ordering: '-is_pinned,position',
    })
    wrapper.unmount()
  })

  it('转换待办成功后关闭对话框并通过提示动作跳转', async () => {
    const { wrapper, router, store } = await mountDrawer({ open: true })
    const note = storedNote(store, 1)
    wrapper.findComponent(StickyNoteDrawerItem).vm.$emit('convert', note)
    await nextTick()
    expect(wrapper.findComponent(ConvertStickyNoteDialog).props('modelValue')).toBe(true)
    mocks.convertToTodo.mockResolvedValue({
      sticky_note: { ...note, is_archived: true },
      todo: { id: 9, title: note.title },
    })

    wrapper.findComponent(ConvertStickyNoteDialog).vm.$emit('confirm', 1, { priority: 'high' })
    await flushPromises()
    expect(mocks.convertToTodo).toHaveBeenCalledWith(1, { priority: 'high' })
    expect(wrapper.findComponent(ConvertStickyNoteDialog).exists()).toBe(false)
    expect(store.todosById['9']?.title).toBe(note.title)
    const navigated = new Promise<void>((resolve) => {
      router.afterEach(() => {
        resolve()
      })
    })
    useSnackbarState().runAction()
    await navigated
    expect(router.currentRoute.value.fullPath).toBe('/todos?todo=9')
    wrapper.unmount()
  })

  it('空态主按钮聚焦新建，筛选空态可清除，错误态可重试', async () => {
    mocks.listPage.mockResolvedValueOnce(stickyPage([]))
    const empty = await mountDrawer({ open: true, intent: { focusQuickAdd: false } })
    expect(empty.wrapper.findComponent(AppEmptyState).props('title')).toBe('还没有便签')
    expect(empty.wrapper.findComponent(AppErrorState).exists()).toBe(false)
    expect(empty.wrapper.findComponent(VVirtualScroll).exists()).toBe(false)
    expect(empty.wrapper.find('[data-test="sticky-notes-loading"]').exists()).toBe(false)
    await empty.wrapper.find('[data-test="sticky-note-empty-create"]').trigger('click')
    await flushPromises()
    expect(mocks.focusQuickAdd).toHaveBeenCalledTimes(1)
    empty.wrapper.unmount()

    mocks.focusQuickAdd.mockClear()
    const filtered = await mountDrawer({ open: true, intent: { search: '不匹配' } })
    expect(filtered.wrapper.findComponent(AppEmptyState).props('title')).toBe('没有匹配的便签')
    await filtered.wrapper.find('.app-empty-state .v-btn').trigger('click')
    await flushPromises()
    expect(filtered.store.filters.search).toBe('')
    filtered.wrapper.unmount()

    mocks.listPage.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '网络失败', null),
    )
    const failed = await mountDrawer({ open: true })
    expect(failed.wrapper.findComponent(AppErrorState).text()).toContain('网络失败')
    expect(failed.wrapper.findComponent(AppEmptyState).exists()).toBe(false)
    expect(failed.wrapper.findComponent(VVirtualScroll).exists()).toBe(false)
    await failed.wrapper.find('.app-error-state .v-btn').trigger('click')
    await flushPromises()
    expect(failed.wrapper.findAllComponents(StickyNoteDrawerItem)).toHaveLength(2)
    expect(failed.wrapper.findComponent(AppErrorState).exists()).toBe(false)
    failed.wrapper.unmount()
  })

  it('固定 112 像素行高并只挂载可视窗口，列表区域由 ResizeObserver 测量', async () => {
    const notes = Array.from({ length: 60 }, (_, index) => ({
      ...at(copyStickyNoteFixtures(), 1),
      id: index + 1,
      position: index,
      title: `抽屉便签 ${String(index + 1)}`,
    }))
    mocks.listPage.mockResolvedValueOnce(stickyPage(notes))
    const { wrapper } = await mountDrawer({ open: true })

    const virtual = wrapper.findComponent(VVirtualScroll)
    expect(virtual.props('items')).toHaveLength(60)
    expect(virtual.props('itemHeight')).toBe(112)
    expect(virtual.props('height')).toBe(400)
    const rendered = wrapper.findAllComponents(StickyNoteDrawerItem)
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.length).toBeLessThan(notes.length)
    expect(mocks.observe).toHaveBeenCalledWith(
      wrapper.get('[data-test="sticky-note-drawer-list-region"]').element,
    )
    const resize = mocks.captureResize.mock.calls[0]?.[0] as ResizeObserverCallback | undefined
    expect(resize).toBeDefined()
    resize?.([], {} as ResizeObserver)
    expect(virtual.props('height')).toBe(400)
    resize?.([{ contentRect: { height: 640 } } as ResizeObserverEntry], {} as ResizeObserver)
    await nextTick()
    expect(virtual.props('height')).toBe(640)
    wrapper.unmount()
    // Vuetify 内部组件与抽屉共用全局 ResizeObserver 桩，卸载时都会 disconnect，故只断言发生过清理。
    expect(mocks.disconnect).toHaveBeenCalled()
  })

  it('滚动进入底部 80 像素区域自动续页，加载中与无续页时防重入', async () => {
    const { wrapper, store, uiStore } = await mountDrawer({ open: true })
    const target = wrapper.get('[data-test="sticky-note-drawer-wall"]').element as HTMLElement
    setScrollMetrics(target)
    target.scrollTop = 800
    target.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(mocks.listNext).not.toHaveBeenCalled()

    const request = deferred<StickyNotePage>()
    mocks.listNext.mockReturnValueOnce(request.promise)
    store.pagination.next = '/sticky-notes/?page=2'
    await nextTick()
    target.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(mocks.listNext).toHaveBeenCalledTimes(1)
    expect(mocks.listNext).toHaveBeenCalledWith('/sticky-notes/?page=2')
    expect(store.loadingMore).toBe(true)
    const loading = wrapper.get('[data-test="sticky-note-loading-more"]')
    expect(loading.attributes('aria-live')).toBe('polite')
    expect(loading.find('.v-progress-circular').exists()).toBe(true)

    target.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(mocks.listNext).toHaveBeenCalledTimes(1)
    request.resolve({
      count: 3,
      next: null,
      previous: null,
      results: [{ ...at(copyStickyNoteFixtures(), 1), id: 4, position: 2 }],
    })
    await flushPromises()
    expect(store.loadingMore).toBe(false)
    expect(wrapper.find('[data-test="sticky-note-loading-more"]').exists()).toBe(false)

    target.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(mocks.listNext).toHaveBeenCalledTimes(1)
    const remove = vi.spyOn(target, 'removeEventListener')
    uiStore.closeStickyNotes()
    await nextTick()
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function))
    wrapper.unmount()
  })

  it('列表滚动超过阈值后显示悬浮返回顶部并平滑回顶', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    )
    const { wrapper } = await mountDrawer({ open: true })
    const target = wrapper.get('[data-test="sticky-note-drawer-wall"]').element as HTMLElement
    setScrollMetrics(target)
    const scrollTo = vi.fn()
    Object.defineProperty(target, 'scrollTo', { configurable: true, value: scrollTo })
    expect(wrapper.find('[data-test="back-to-top"]').exists()).toBe(false)

    target.scrollTop = 600
    target.dispatchEvent(new Event('scroll'))
    await nextTick()
    const wrapperFloating = wrapper.get('.global-sticky-note-drawer-back-to-top')
    const button = wrapperFloating.get('[data-test="back-to-top"]')
    expect(button.text()).toContain('回到顶部')
    await button.trigger('click')
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
    wrapper.unmount()
  })

  it('桌面宽 440，移动端全宽，紧凑行与管理标签对话框可用', async () => {
    const desktop = await mountDrawer({ open: true })
    const drawer = desktop.wrapper.findComponent(VNavigationDrawer)
    expect(drawer.props('width')).toBe(440)
    expect(drawer.props('temporary')).toBe(true)
    expect(drawer.props('location')).toBe('end')
    expect(desktop.wrapper.findComponent(StickyNoteDrawerItem).props('total')).toBe(2)
    await desktop.wrapper.find('[aria-label="管理标签"]').trigger('click')
    expect(desktop.wrapper.findComponent(TagManageDialog).props('modelValue')).toBe(true)
    desktop.wrapper.unmount()

    mocks.smAndDown = true
    const mobile = await mountDrawer({ open: true })
    expect(mobile.wrapper.findComponent(VNavigationDrawer).props('width')).toBe('100%')
    mobile.wrapper.unmount()
  })

  it('续页失败显示回滚提示，越界移动不发起排序', async () => {
    const { wrapper, store } = await mountDrawer({ open: true })
    // 越界移动必须在滚动前发出：滚到 800px 后虚拟列表窗口已移出这两项，
    // 子组件不再渲染，挪到后面发出的 move 事件会被真实组件吞掉（无法覆盖守卫分支）。
    const items = wrapper.findAllComponents(StickyNoteDrawerItem)
    expect(items).toHaveLength(2)
    items[0]?.vm.$emit('move', 1, -1)
    items[1]?.vm.$emit('move', 2, 1)
    items[0]?.vm.$emit('move', 999, 1)
    await flushPromises()
    expect(mocks.reorder).not.toHaveBeenCalled()

    const target = wrapper.get('[data-test="sticky-note-drawer-wall"]').element as HTMLElement
    setScrollMetrics(target)
    store.pagination.next = '/sticky-notes/?page=2'
    mocks.listNext.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '续页失败', null),
    )
    target.scrollTop = 800
    target.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('续页失败')
    wrapper.unmount()
  })

  it('保存与转换操作锁拦截重复提交，Store 空结果保持对话框', async () => {
    const { wrapper, store } = await mountDrawer({ open: true })
    const note = storedNote(store, 1)
    const input = { title: note.title, content: note.content, color: note.color, tag_ids: [1] }
    wrapper.findComponent(StickyNoteDrawerItem).vm.$emit('edit', note)
    await nextTick()
    const edit = wrapper.findComponent(StickyNoteEditDialog)
    store.mutationPendingIds.add('1')
    edit.vm.$emit('save', 1, input)
    await flushPromises()
    expect(edit.props('modelValue')).toBe(true)
    store.mutationPendingIds.delete('1')

    const saveRequest = deferred<StickyNote>()
    mocks.update.mockReturnValueOnce(saveRequest.promise)
    edit.vm.$emit('save', 1, input)
    edit.vm.$emit('save', 1, input)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    saveRequest.resolve({ ...note, title: '保存成功' })
    await flushPromises()
    expect(wrapper.findComponent(StickyNoteEditDialog).exists()).toBe(false)

    wrapper.findComponent(StickyNoteDrawerItem).vm.$emit('convert', note)
    await nextTick()
    const convert = wrapper.findComponent(ConvertStickyNoteDialog)
    store.mutationPendingIds.add('1')
    convert.vm.$emit('confirm', 1, {})
    await flushPromises()
    expect(convert.props('modelValue')).toBe(true)
    store.mutationPendingIds.delete('1')

    const convertRequest = deferred<{
      sticky_note: StickyNote
      todo: { id: number; title: string }
    }>()
    mocks.convertToTodo.mockReturnValueOnce(convertRequest.promise)
    convert.vm.$emit('confirm', 1, {})
    convert.vm.$emit('confirm', 1, {})
    expect(mocks.convertToTodo).toHaveBeenCalledTimes(1)
    convertRequest.resolve({
      sticky_note: { ...note, is_archived: true },
      todo: { id: 9, title: note.title },
    })
    await flushPromises()
    expect(wrapper.findComponent(ConvertStickyNoteDialog).exists()).toBe(false)
    wrapper.unmount()
  })

  it('转换失败保持对话框并提示错误', async () => {
    const { wrapper } = await mountDrawer({ open: true })
    const note = copyStickyNoteFixtures()[0]
    if (note === undefined) {
      throw new Error('缺少便签夹具')
    }
    wrapper.findComponent(StickyNoteDrawerItem).vm.$emit('convert', note)
    await nextTick()
    const convert = wrapper.findComponent(ConvertStickyNoteDialog)
    mocks.convertToTodo.mockRejectedValueOnce(
      new ApiError('network', 'apiErrors.network', '转换失败', null),
    )
    convert.vm.$emit('confirm', note.id, {})
    await flushPromises()

    expect(useSnackbarState().state.message).toContain('转换失败')
    expect(wrapper.findComponent(ConvertStickyNoteDialog).props('modelValue')).toBe(true)
    wrapper.unmount()
  })

  it('编辑、转换、标签管理与导航抽屉的 v-model 均能关闭对应界面', async () => {
    const { wrapper, store, uiStore } = await mountDrawer({ open: true })
    const drawer = wrapper.findComponent(VNavigationDrawer)
    drawer.vm.$emit('update:modelValue', true)
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    drawer.vm.$emit('update:modelValue', false)
    expect(uiStore.stickyNoteDrawerOpen).toBe(false)
    uiStore.openStickyNotes()
    await flushPromises()

    const note = storedNote(store, 1)
    wrapper.findComponent(StickyNoteDrawerItem).vm.$emit('edit', note)
    await nextTick()
    wrapper.findComponent(StickyNoteEditDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.findComponent(StickyNoteEditDialog).props('modelValue')).toBe(false)

    wrapper.findComponent(StickyNoteDrawerItem).vm.$emit('convert', note)
    await nextTick()
    wrapper.findComponent(ConvertStickyNoteDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.findComponent(ConvertStickyNoteDialog).props('modelValue')).toBe(false)

    await wrapper.find('[aria-label="管理标签"]').trigger('click')
    wrapper.findComponent(TagManageDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.findComponent(TagManageDialog).props('modelValue')).toBe(false)
    wrapper.unmount()
  })

  it('无抽屉内容时跳过观察器，非元素与无嵌套滚动节点均安全返回', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useUiStore().openStickyNotes()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const noContent = mount(GlobalStickyNoteDrawer, {
      global: {
        plugins: [pinia, router],
        stubs: { VNavigationDrawer: { template: '<div />' } },
      },
    })
    await flushPromises()
    expect(mocks.observe).not.toHaveBeenCalled()
    noContent.unmount()

    const plain = await mountDrawer({ open: true })
    plain.wrapper.unmount()
    const plainPinia = createPinia()
    setActivePinia(plainPinia)
    useUiStore().openStickyNotes()
    const plainWrapper = mount(GlobalStickyNoteDrawer, {
      global: {
        plugins: [plainPinia, router],
        renderStubDefaultSlot: true,
        stubs: {
          VNavigationDrawer: true,
          VVirtualScroll: PlainVirtualScrollStub,
          StickyNoteQuickAdd: QuickAddStub,
          StickyNoteToolbar: true,
          StickyNoteEditDialog: true,
          ConvertStickyNoteDialog: true,
          TagManageDialog: true,
        },
      },
    })
    await flushPromises()
    expect(plainWrapper.find('.plain-virtual-root').exists()).toBe(true)
    expect(plainWrapper.find('.global-sticky-note-drawer-back-to-top').exists()).toBe(false)
    plainWrapper.unmount()
  })
})
