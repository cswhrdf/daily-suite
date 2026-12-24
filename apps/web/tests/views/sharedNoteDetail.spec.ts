import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import { list as listFolders } from '@/api/folders'
import type { Note, SharedNoteDetail } from '@/api/notes'
import { useSnackbarState } from '@/composables/useSnackbar'
import { useAuthStore } from '@/stores/auth'
import SharedNoteDetailView from '@/views/SharedNoteDetailView.vue'

import { copyMarkdownNoteFixtures } from '../fixtures/entities'
import { NotePreviewStub } from '../fixtures/notePreviewStub'
import { at } from '../utils/data'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/SharedNoteDetailView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

const navigation = vi.hoisted(
  (): {
    push: ReturnType<typeof vi.fn>
    noteId: string
    query: Record<string, string | string[]>
    routeQuery: Record<string, string | string[]>
  } => ({
    push: vi.fn(),
    noteId: '11',
    query: {},
    routeQuery: {},
  }),
)
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  const { reactive } = await import('vue')
  navigation.routeQuery = reactive(navigation.query)
  return {
    ...actual,
    useRoute: () => ({ params: { id: navigation.noteId }, query: navigation.routeQuery }),
    useRouter: () => ({ push: navigation.push }),
  }
})

const mocks = vi.hoisted(() => ({
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  getSharedFolders: vi.fn(),
  copyShared: vi.fn(),
  list: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  getShared: mocks.getShared,
  getSharedIndex: mocks.getSharedIndex,
  getSharedFolders: mocks.getSharedFolders,
  copyShared: mocks.copyShared,
  list: mocks.list,
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
}))
vi.mock('@/api/folders', () => ({
  list: vi.fn().mockResolvedValue([]),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}))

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

function apiError(kind: ApiError['kind'], message: string, status: number | null = null): ApiError {
  return new ApiError(kind, 'apiErrors.network', message, status)
}

const sharedDetail: SharedNoteDetail = {
  id: 11,
  title: '共享详情',
  content_text: '摘要',
  author: { id: 2, username: 'bob' },
  updated_at: '2026-12-01T08:00:00Z',
  is_public: true,
  content_md: '# 正文\n\n[[其他]]',
  resolved_plugins: { mermaid: false, math_katex: true, html_style: true },
  resolved_styles: ['.shared{color:green}'],
}

interface Mounted {
  wrapper: VueWrapper
}

async function mountView(meId: number | null = 1): Promise<Mounted> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.me = meId === null ? null : { id: meId, username: meId === 1 ? 'alice' : 'bob' }
  // 路由查询对象在挂载前从当前测试意图同步到响应式对象，供 watcher 监听。
  for (const key of Object.keys(navigation.routeQuery)) {
    Reflect.deleteProperty(navigation.routeQuery, key)
  }
  Object.assign(navigation.routeQuery, navigation.query)
  const wrapper = mount(SharedNoteDetailView, {
    attachTo: document.body,
    global: {
      plugins: [pinia],
      stubs: { NotePreview: NotePreviewStub },
    },
  })
  await flushPromises()
  return { wrapper }
}

beforeEach(() => {
  display.smAndDown = false
  navigation.noteId = '11'
  navigation.query = {}
  navigation.push.mockReset()
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.getSharedIndex.mockResolvedValue([])
  mocks.getSharedFolders.mockResolvedValue([])
  mocks.list.mockResolvedValue([])
  useSnackbarState().dismiss()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SharedNoteDetailView', () => {
  it('加载后展示只读详情、按作者插件解析预览，并完成返回与复制动作', async () => {
    const loading = deferred<SharedNoteDetail>()
    mocks.getShared.mockReturnValueOnce(loading.promise)
    const { wrapper } = await mountView()
    expect(wrapper.find('.shared-note-skeleton-row').exists()).toBe(true)

    loading.resolve(sharedDetail)
    await flushPromises()
    expect(mocks.getShared).toHaveBeenCalledWith(11)
    expect(wrapper.get('[data-test="shared-detail-title"]').text()).toBe('共享详情')
    expect(wrapper.get('[data-test="shared-detail-readonly"]').text()).toContain('只读')
    expect(wrapper.get('[data-test="shared-detail-author"]').text()).toContain('bob')
    expect(wrapper.find('[data-test="shared-detail-open-mine"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="shared-detail-back"]').exists()).toBe(false)
    expect(wrapper.find('.shared-note-actions').exists()).toBe(false)
    const header = wrapper.get('.shared-note-header').element
    expect(header.firstElementChild).toBe(wrapper.get('[data-test="shared-detail-title"]').element)
    const preview = wrapper.findComponent(NotePreviewStub)
    expect(preview.props('pluginKeys')).toEqual(['html_style', 'math_katex'])
    expect(preview.props('resolvedStyleCssList')).toEqual(['.shared{color:green}'])
    expect((preview.props('noteIndex') as Map<string, readonly number[]>).size).toBe(0)

    const copyRequest = deferred<Note>()
    mocks.copyShared.mockReturnValueOnce(copyRequest.promise)
    await wrapper.get('[data-test="shared-detail-copy"]').trigger('click')
    expect(mocks.copyShared).toHaveBeenCalledWith(11)
    const copied: Note = { ...at(copyMarkdownNoteFixtures(), 0), id: 99, title: '共享详情 副本' }
    copyRequest.resolve(copied)
    await flushPromises()
    const snackbar = useSnackbarState()
    expect(snackbar.state.message).toContain('共享详情 副本')
    expect(snackbar.state.actionLabel).toBe('打开')
    snackbar.runAction()
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({ path: '/notes', query: { note: '99' } })

    mocks.copyShared.mockRejectedValueOnce(apiError('network', '复制失败'))
    await wrapper.get('[data-test="shared-detail-copy"]').trigger('click')
    await flushPromises()
    expect(useSnackbarState().state.message).toContain('复制失败')
    wrapper.unmount()
  })

  it('本人笔记显示打开入口、使用自己的标题索引，移动端提供返回目录与底部操作栏', async () => {
    const ownDetail: SharedNoteDetail = {
      ...sharedDetail,
      author: { id: 1, username: 'alice' },
    }
    mocks.getShared.mockResolvedValueOnce(ownDetail)
    const desktop = await mountView(1)
    await flushPromises()
    expect(desktop.wrapper.find('[data-test="shared-detail-open-mine"]').exists()).toBe(true)
    expect(desktop.wrapper.find('[data-test="shared-detail-copy"]').exists()).toBe(false)
    expect(desktop.wrapper.find('.shared-note-actions').exists()).toBe(false)
    expect(desktop.wrapper.find('[data-test="shared-detail-back"]').exists()).toBe(false)

    await desktop.wrapper.get('[data-test="shared-detail-open-mine"]').trigger('click')
    expect(navigation.push).toHaveBeenCalledWith({ path: '/notes', query: { note: '11' } })
    const preview = desktop.wrapper.findComponent(NotePreviewStub)
    preview.vm.$emit('open-note', 5)
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({ path: '/notes', query: { note: '5' } })
    preview.vm.$emit('open-note', 5, '小节')
    await flushPromises()
    expect(navigation.push).toHaveBeenLastCalledWith({
      path: '/notes',
      query: { note: '5', anchor: '小节' },
    })
    desktop.wrapper.unmount()

    display.smAndDown = true
    mocks.getShared.mockResolvedValueOnce(ownDetail)
    const mobile = await mountView(1)
    await flushPromises()
    expect(mobile.wrapper.find('[data-test="shared-detail-back"]').exists()).toBe(true)
    expect(mobile.wrapper.find('[data-test="shared-detail-copy"]').exists()).toBe(false)
    expect(
      mobile.wrapper
        .get('.shared-note-header')
        .element.firstElementChild?.getAttribute('data-test'),
    ).toBe('shared-detail-back')
    const footerOpen = mobile.wrapper
      .findAll('[data-test="shared-detail-open-mine"]')
      .find((item) => item.classes().includes('v-btn--block'))
    if (footerOpen === undefined) {
      throw new Error('找不到底部打开按钮')
    }
    await footerOpen.trigger('click')
    expect(navigation.push).toHaveBeenCalledWith({ path: '/notes', query: { note: '11' } })
    await mobile.wrapper.get('[data-test="shared-detail-back"]').trigger('click')
    expect(navigation.push).toHaveBeenLastCalledWith({ name: 'notes-shared' })
    mobile.wrapper.unmount()
  })

  it('移动端他人笔记在底部操作栏提供复制与返回目录', async () => {
    display.smAndDown = true
    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    const { wrapper } = await mountView(1)
    await flushPromises()
    expect(wrapper.find('[data-test="shared-detail-open-mine"]').exists()).toBe(false)
    const footerCopy = wrapper
      .findAll('[data-test="shared-detail-copy"]')
      .find((item) => item.classes().includes('v-btn--block'))
    if (footerCopy === undefined) {
      throw new Error('找不到底部复制按钮')
    }
    mocks.copyShared.mockResolvedValueOnce({
      ...at(copyMarkdownNoteFixtures(), 0),
      id: 99,
      title: '共享详情 副本',
    })
    await footerCopy.trigger('click')
    await flushPromises()
    expect(mocks.copyShared).toHaveBeenCalledWith(11)
    wrapper.unmount()
  })

  it('已不再公开时展示空态并可返回列表', async () => {
    mocks.getShared.mockRejectedValueOnce(apiError('not_found', '不再公开', 404))
    const { wrapper } = await mountView()
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-unavailable"]').text()).toContain('已不再公开')
    expect(wrapper.get('[data-test="shared-detail-clear"]').text()).toBe('清除选中')

    await wrapper.get('[data-test="shared-detail-unavailable"] .v-btn').trigger('click')
    expect(navigation.push).toHaveBeenCalledWith({ name: 'notes-shared' })
    wrapper.unmount()
  })

  it('移动端不再公开时空态动作显示返回目录', async () => {
    display.smAndDown = true
    mocks.getShared.mockRejectedValueOnce(apiError('not_found', '不再公开', 404))
    const { wrapper } = await mountView()
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-clear"]').text()).toBe('返回目录')
    wrapper.unmount()
  })

  it('共享详情中的跨用户引用按共享索引跳转详情或按作者标题筛选', async () => {
    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    mocks.list.mockResolvedValueOnce([
      { ...at(copyMarkdownNoteFixtures(), 0), id: 5, title: '自己的公开笔记' },
    ])
    mocks.getSharedIndex.mockResolvedValueOnce([
      { id: 7, title: '其他', username: 'bob' },
      { id: 8, title: '其他', username: 'bob' },
      { id: 9, title: '唯一', username: 'carol' },
    ])
    const { wrapper } = await mountView(1)
    await flushPromises()
    const preview = wrapper.findComponent(NotePreviewStub)
    expect(preview.props('currentUsername')).toBe('alice')
    expect((preview.props('noteIndex') as Map<string, readonly number[]>).size).toBe(0)
    const selfIndex = preview.props('selfIndex') as Map<string, readonly number[]>
    expect(selfIndex.get('自己的公开笔记')).toEqual([5])
    const sharedIndex = preview.props('sharedIndex') as Map<string, readonly number[]>
    expect(sharedIndex.get('bob\u0000其他')).toEqual([7, 8])
    expect(sharedIndex.get('carol\u0000唯一')).toEqual([9])

    preview.vm.$emit('open-shared-note', 9)
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({
      name: 'notes-shared-detail',
      params: { id: 9 },
      query: {},
    })
    preview.vm.$emit('open-shared-note', 9, '小节')
    await flushPromises()
    expect(navigation.push).toHaveBeenLastCalledWith({
      name: 'notes-shared-detail',
      params: { id: 9 },
      query: { anchor: '小节' },
    })

    preview.vm.$emit('open-shared-search', 'bob', '其他')
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({
      name: 'notes-shared',
      query: { author: 'bob', title: '其他' },
    })
    wrapper.unmount()
  })

  it('带锚点打开共享详情时滚动到匹配标题', async () => {
    navigation.query = { anchor: '小节' }
    mocks.getShared.mockResolvedValueOnce({ ...sharedDetail, content_md: '## 小节' })
    const root = document.createElement('div')
    root.dataset['test'] = 'note-preview'
    const heading = document.createElement('h2')
    heading.textContent = '小节'
    root.append(heading)
    document.body.append(root)
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    })
    const { wrapper } = await mountView(1)
    await flushPromises()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    wrapper.unmount()
  })

  it('带块打开共享详情时滚动高亮目标块，并透传块参数跳转', async () => {
    navigation.query = { block: 'blk' }
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList)
    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    const root = document.createElement('div')
    root.dataset['test'] = 'note-preview'
    const paragraph = document.createElement('p')
    paragraph.textContent = '目标段落'
    const marker = document.createElement('span')
    marker.className = 'note-block-marker'
    marker.dataset['noteBlockId'] = 'blk'
    paragraph.append(marker)
    const announce = document.createElement('span')
    announce.dataset['test'] = 'note-block-announce'
    root.append(paragraph, announce)
    document.body.append(root)
    const scrollIntoView = vi.fn()
    Object.defineProperty(paragraph, 'scrollIntoView', { value: scrollIntoView })

    const { wrapper } = await mountView(1)
    await flushPromises()
    await vi.waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
      expect(paragraph.classList.contains('note-block-highlight')).toBe(true)
      expect(announce.textContent).toBe('已定位到块')
    })

    const preview = wrapper.findComponent(NotePreviewStub)
    preview.vm.$emit('open-shared-note', 9, undefined, 'blk')
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({
      name: 'notes-shared-detail',
      params: { id: 9 },
      query: { block: 'blk' },
    })
    preview.vm.$emit('open-note', 5, '小节', 'blk')
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith({
      path: '/notes',
      query: { note: '5', anchor: '小节', block: 'blk' },
    })
    wrapper.unmount()
  })

  it('当前用户信息缺失且自己的笔记加载失败时仍展示只读详情', async () => {
    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    mocks.list.mockRejectedValueOnce(apiError('network', '自己的笔记加载失败'))
    const { wrapper } = await mountView(null)
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-title"]').text()).toBe('共享详情')
    expect(wrapper.findComponent(NotePreviewStub).props('currentUsername')).toBe('')
    wrapper.unmount()
  })

  it('自己的文件夹路径索引加载失败时不影响只读详情展示', async () => {
    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    vi.mocked(listFolders).mockRejectedValueOnce(apiError('network', '文件夹加载失败'))
    const { wrapper } = await mountView(1)
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-title"]').text()).toBe('共享详情')
    wrapper.unmount()
  })

  it('其他加载失败展示错误态，重试成功后渲染详情', async () => {
    mocks.getShared.mockRejectedValueOnce(apiError('network', '详情失败'))
    const { wrapper } = await mountView()
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-error"]').text()).toContain('详情失败')

    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    await wrapper.get('[data-test="shared-detail-error"] .v-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-title"]').text()).toBe('共享详情')
    wrapper.unmount()
  })

  it('查询参数为数组时取首项，预览容器缺失时安全跳过滚动', async () => {
    navigation.query = { anchor: ['缺失锚点'], block: ['缺失块'] }
    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    const { wrapper } = await mountView(1)
    await flushPromises()
    await flushPromises()
    expect(wrapper.get('[data-test="shared-detail-title"]').text()).toBe('共享详情')
    expect(wrapper.find('[data-test="note-preview"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('同一页面内锚点与块查询变化时重新滚动定位', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList)
    mocks.getShared.mockResolvedValueOnce(sharedDetail)
    const root = document.createElement('div')
    root.dataset['test'] = 'note-preview'
    const heading = document.createElement('h2')
    heading.textContent = '小节'
    const paragraph = document.createElement('p')
    paragraph.textContent = '目标段落'
    const marker = document.createElement('span')
    marker.className = 'note-block-marker'
    marker.dataset['noteBlockId'] = 'blk'
    paragraph.append(marker)
    const announce = document.createElement('span')
    announce.dataset['test'] = 'note-block-announce'
    root.append(heading, paragraph, announce)
    document.body.append(root)
    const headingScroll = vi.fn()
    const blockScroll = vi.fn()
    Object.defineProperty(heading, 'scrollIntoView', { value: headingScroll })
    Object.defineProperty(paragraph, 'scrollIntoView', { value: blockScroll })

    const { wrapper } = await mountView(1)
    await flushPromises()
    expect(headingScroll).not.toHaveBeenCalled()

    navigation.routeQuery['anchor'] = '小节'
    await flushPromises()
    expect(headingScroll).toHaveBeenCalledWith({ block: 'start' })

    navigation.routeQuery['block'] = 'blk'
    await vi.waitFor(() => {
      expect(blockScroll).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
      expect(paragraph.classList.contains('note-block-highlight')).toBe(true)
    })
    wrapper.unmount()
  })
})
