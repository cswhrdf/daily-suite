import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { VDialog, VMenu, VSwitch } from 'vuetify/components'

import { ApiError } from '@/api/errors'
import type { Note, SharedNote, SharedNoteDetail, SharedNotePage } from '@/api/notes'
import InsertNoteLinkDialog from '@/components/notes/InsertNoteLinkDialog.vue'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'

import { at } from '../utils/data'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listShared: vi.fn(),
  listFolders: vi.fn(),
  getShared: vi.fn(),
  getSharedFolders: vi.fn(),
}))
const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

vi.mock('@/api/notes', () => ({
  list: mocks.list,
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  listShared: mocks.listShared,
  listSharedNext: vi.fn(),
  getShared: mocks.getShared,
  getSharedIndex: vi.fn(),
  getSharedFolders: mocks.getSharedFolders,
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
  void allure.feature('components/InsertNoteLinkDialog')
  void allure.layer('unit')
  void allure.severity('normal')
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.listFolders.mockResolvedValue([])
  mocks.getSharedFolders.mockResolvedValue([])
  mocks.getShared.mockResolvedValue({
    ...sharedNote,
    content_md: '',
    resolved_plugins: {},
  })
  display.smAndDown = false
})

afterEach(() => {
  document.body.innerHTML = ''
})

const ownNotes: Note[] = [
  {
    id: 1,
    folder_id: null,
    title: '项目决策记录',
    content_md: '# 决策',
    content_text: '摘要一',
    position: 0,
    is_public: false,
    version: 0,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
  },
  {
    id: 2,
    folder_id: null,
    title: '会议清单',
    content_md: '# 会议',
    content_text: '摘要二',
    position: 1,
    is_public: false,
    version: 0,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
  },
  {
    id: 3,
    folder_id: null,
    title: '同名',
    content_md: '',
    content_text: '',
    position: 2,
    is_public: false,
    version: 0,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
  },
  {
    id: 4,
    folder_id: null,
    title: '同名',
    content_md: '',
    content_text: '',
    position: 3,
    is_public: false,
    version: 0,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
  },
  {
    id: 5,
    folder_id: null,
    title: '坏[标题]',
    content_md: '',
    content_text: '',
    position: 4,
    is_public: false,
    version: 0,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
  },
]

const sharedNote: SharedNote = {
  id: 11,
  title: '公开笔记',
  content_text: '公开摘要',
  author: { id: 2, username: 'bob' },
  updated_at: '2026-12-01T08:00:00Z',
  is_public: true,
}

function sharedPage(results: SharedNote[], next: string | null = null): SharedNotePage {
  return { count: results.length, next, previous: null, results }
}

function element(selector: string): HTMLElement {
  const found = document.querySelector(selector)
  if (!(found instanceof HTMLElement)) {
    throw new Error(`找不到元素：${selector}`)
  }
  return found
}

function input(testId: string): HTMLInputElement {
  return element(`[data-test="${testId}"] input`) as HTMLInputElement
}

function setInput(testId: string, value: string): void {
  const target = input(testId)
  target.value = value
  target.dispatchEvent(new Event('input', { bubbles: true }))
}

async function waitDebounce(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 320))
  await flushPromises()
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

async function mountDialog(
  initialAlias = '',
  notes: Note[] = ownNotes,
): Promise<ReturnType<typeof mount>> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useNotesStore()
  mocks.list.mockResolvedValue(notes)
  await store.fetchNotes()
  const wrapper = mount(InsertNoteLinkDialog, {
    attachTo: document.body,
    props: { initialAlias, modelValue: false },
    global: { plugins: [pinia] },
  })
  await flushPromises()
  await wrapper.setProps({ modelValue: true })
  await flushPromises()
  return wrapper
}

describe('InsertNoteLinkDialog', () => {
  it('初始展示自己的笔记候选与公开提示，选中文档预填别名并拼装插入语法', async () => {
    const wrapper = await mountDialog(' 选中文本 ')
    useNotesStore().activeNoteId = 1
    await nextTick()
    expect(
      document.querySelector(
        '[data-test="insert-link-dialog"] .insert-link-heading .mdi-link-variant-plus',
      ),
    ).not.toBeNull()
    expect(element('[data-test="insert-link-item-own-1"]').textContent).toContain('当前笔记')
    expect(element('[data-test="insert-link-minimum"]').textContent).toContain('至少 2 个字符')
    expect(document.querySelector('[data-test="insert-link-item-own-5"]')).toBeNull()
    expect(element('[data-test="insert-link-own-section"]').textContent).toContain('4 条')
    expect(document.querySelector('[data-test="insert-link-item-own-1"]')).not.toBeNull()
    expect(input('insert-link-alias').disabled).toBe(true)
    expect(element('[data-test="insert-link-submit"]').hasAttribute('disabled')).toBe(true)
    expect(document.querySelector('[data-test="insert-link-item-own-3"]')?.textContent).toContain(
      '同名 ×2',
    )

    const ownItem = element('[data-test="insert-link-item-own-1"]')
    ownItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    ownItem.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    ownItem.click()
    await nextTick()
    expect(input('insert-link-alias').disabled).toBe(false)
    expect(input('insert-link-alias').value).toBe('选中文本')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[项目决策记录|选中文本]]',
    )

    setInput('insert-link-alias', '别名')
    setInput('insert-link-anchor', '#小节')
    await nextTick()
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[项目决策记录#小节|别名]]',
    )
    element('[data-test="insert-link-submit"]').click()
    await flushPromises()
    expect(wrapper.emitted('insert')).toEqual([['[[项目决策记录#小节|别名]]']])
    expect(wrapper.emitted('update:modelValue')).toContainEqual([false])
    wrapper.unmount()
  })

  it('支持嵌入、路径与块 ID 拼装，非法输入展示错误并禁用插入', async () => {
    const wrapper = await mountDialog()
    expect(input('insert-link-path').disabled).toBe(true)
    expect(input('insert-link-block').disabled).toBe(true)
    expect(wrapper.findComponent(VSwitch).props('disabled')).toBe(true)

    element('[data-test="insert-link-item-own-1"]').click()
    await nextTick()
    expect(input('insert-link-path').disabled).toBe(false)
    expect(input('insert-link-block').disabled).toBe(false)
    expect(wrapper.findComponent(VSwitch).props('disabled')).toBe(false)

    setInput('insert-link-path', ' 项目 / 子目录 // ')
    setInput('insert-link-block', ' ^b1 ')
    setInput('insert-link-anchor', '小节')
    setInput('insert-link-alias', '别名')
    wrapper.findComponent(VSwitch).vm.$emit('update:modelValue', true)
    await nextTick()
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '![[项目/子目录/项目决策记录^b1#小节|别名]]',
    )
    element('[data-test="insert-link-submit"]').click()
    await flushPromises()
    expect(wrapper.emitted('insert')).toEqual([['![[项目/子目录/项目决策记录^b1#小节|别名]]']])
    wrapper.unmount()

    const invalid = await mountDialog()
    element('[data-test="insert-link-item-own-1"]').click()
    await nextTick()
    setInput('insert-link-block', 'bad id')
    await nextTick()
    expect(document.body.textContent).toContain('块 ID 仅支持字母、数字、- 和 _')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe('[[项目决策记录]]')
    expect(element('[data-test="insert-link-submit"]').hasAttribute('disabled')).toBe(true)
    element('[data-test="insert-link-submit"]').click()
    await flushPromises()
    expect(invalid.emitted('insert')).toBeUndefined()

    setInput('insert-link-block', 'b1')
    setInput('insert-link-path', '项目#目录')
    await nextTick()
    expect(document.body.textContent).toContain('路径不能包含方括号、井号、脱字符、艾特符号或竖线')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[项目决策记录^b1]]',
    )
    expect(element('[data-test="insert-link-submit"]').hasAttribute('disabled')).toBe(true)
    invalid.unmount()
  })

  it('选中当前笔记时禁用嵌入开关并清除已有嵌入状态', async () => {
    const wrapper = await mountDialog()
    useNotesStore().activeNoteId = 1
    await nextTick()
    const switchWrapper = wrapper.findComponent(VSwitch)

    element('[data-test="insert-link-item-own-2"]').click()
    await nextTick()
    expect(switchWrapper.props('disabled')).toBe(false)
    switchWrapper.vm.$emit('update:modelValue', true)
    await nextTick()
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe('![[会议清单]]')

    element('[data-test="insert-link-item-own-1"]').click()
    await nextTick()
    expect(switchWrapper.props('disabled')).toBe(true)
    expect(switchWrapper.props('modelValue')).toBe(false)
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe('[[项目决策记录]]')

    element('[data-test="insert-link-item-own-2"]').click()
    await nextTick()
    expect(switchWrapper.props('disabled')).toBe(false)
    switchWrapper.vm.$emit('update:modelValue', true)
    await nextTick()
    element('[data-test="insert-link-item-own-1"]').dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true }),
    )
    await flushPromises()
    expect(wrapper.emitted('insert')?.at(-1)).toEqual(['[[项目决策记录]]'])
    wrapper.unmount()
  })

  it('公开笔记搜索防抖且过滤竞态，失败可重试，两区皆空提供清空搜索', async () => {
    let resolveStale: ((page: SharedNotePage) => void) | undefined
    mocks.listShared
      .mockReturnValueOnce(
        new Promise<SharedNotePage>((resolve) => {
          resolveStale = resolve
        }),
      )
      .mockResolvedValueOnce(sharedPage([sharedNote], '/next'))
      .mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '公开搜索失败', null))
      .mockResolvedValueOnce(sharedPage([sharedNote]))
      .mockResolvedValueOnce(sharedPage([]))
    const wrapper = await mountDialog()
    setInput('insert-link-search', '单')
    await waitDebounce()
    expect(mocks.listShared).not.toHaveBeenCalled()
    expect(element('[data-test="insert-link-minimum"]').textContent).toContain('至少 2 个字符')

    setInput('insert-link-search', '公开')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenCalledTimes(1)
    expect(mocks.listShared.mock.calls[0]?.[0]).toEqual({ search: '公开', page: 1 })
    const firstOptions = mocks.listShared.mock.calls[0]?.[1] as { signal?: AbortSignal } | undefined
    expect(firstOptions?.signal).toBeInstanceOf(AbortSignal)
    setInput('insert-link-search', '公开笔')
    await waitDebounce()
    expect(mocks.listShared).toHaveBeenCalledTimes(2)
    expect(mocks.listShared.mock.calls[1]?.[0]).toEqual({ search: '公开笔', page: 1 })
    const secondOptions = mocks.listShared.mock.calls[1]?.[1] as
      { signal?: AbortSignal } | undefined
    expect(secondOptions?.signal).toBeInstanceOf(AbortSignal)
    expect(firstOptions?.signal?.aborted).toBe(true)
    resolveStale?.(sharedPage([{ ...sharedNote, id: 99, title: '过期结果' }]))
    await flushPromises()
    expect(document.querySelector('[data-test="insert-link-item-shared-99"]')).toBeNull()
    expect(document.querySelector('[data-test="insert-link-item-shared-11"]')).not.toBeNull()
    expect(document.querySelector('[data-test="insert-link-shared-limit"]')).not.toBeNull()

    const sharedItem = element('[data-test="insert-link-item-shared-11"]')
    sharedItem.click()
    sharedItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    sharedItem.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    await nextTick()
    sharedItem.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('insert')?.at(-1)).toEqual(['[[@bob/公开笔记]]'])
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    setInput('insert-link-search', '项目')
    await waitDebounce()
    expect(element('[data-test="insert-link-shared-error"]').textContent).toContain('公开搜索失败')
    expect(document.querySelector('[data-test="insert-link-item-own-1"]')).not.toBeNull()

    const retryButton = element('[data-test="insert-link-shared-error"] button')
    retryButton.click()
    await flushPromises()
    expect(mocks.listShared).toHaveBeenCalledTimes(4)
    expect(document.querySelector('[data-test="insert-link-item-shared-11"]')).not.toBeNull()

    setInput('insert-link-search', '毫无结果')
    await waitDebounce()
    expect(document.querySelector('[data-test="insert-link-empty"]')).not.toBeNull()
    window.document
      .querySelector<HTMLButtonElement>('[data-test="insert-link-empty"] button')
      ?.click()
    await nextTick()
    expect(input('insert-link-search').value).toBe('')
    expect(document.querySelector('[data-test="insert-link-item-own-1"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('支持键盘选择/回车插入、清除选择与关闭后状态重置', async () => {
    const wrapper = await mountDialog('初始')
    const search = input('insert-link-search')
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-item-own-1"]')?.className).toContain(
      'insert-link-cursor',
    )
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(input('insert-link-alias').disabled).toBe(false)
    expect(document.querySelector('[data-test="insert-link-preview-text"]')?.textContent).toBe(
      '[[项目决策记录|初始]]',
    )

    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    )
    await nextTick()
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-preview-text"]')?.textContent).toBe(
      '[[同名|初始]]',
    )
    element('[data-test="insert-link-selected"] button').click()
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-preview"]')).toBeNull()
    expect(input('insert-link-alias').value).toBe('')
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    await nextTick()
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-preview-text"]')?.textContent).toBe(
      '[[项目决策记录]]',
    )
    element('[data-test="insert-link-submit"]').click()
    await flushPromises()
    expect(wrapper.emitted('insert')).toEqual([['[[项目决策记录]]']])

    await wrapper.setProps({ modelValue: false })
    await flushPromises()
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    expect(document.querySelector('[data-test="insert-link-preview"]')).toBeNull()
    expect(input('insert-link-search').value).toBe('')
    expect(input('insert-link-alias').value).toBe('初始')
    expect(element('[data-test="insert-link-selected"]').textContent).toContain('尚未选择')
    wrapper.unmount()
  })

  it('输入后立即关闭会取消防抖，过期公开错误被忽略，只有自己的候选时可显示公开空态', async () => {
    let rejectStale: ((error: unknown) => void) | undefined
    mocks.listShared
      .mockReturnValueOnce(
        new Promise<SharedNotePage>((_resolve, reject) => {
          rejectStale = reject
        }),
      )
      .mockResolvedValueOnce(sharedPage([]))
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await wrapper.setProps({ modelValue: false })
    await flushPromises()
    expect(mocks.listShared).not.toHaveBeenCalled()

    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    setInput('insert-link-search', '错误')
    await waitDebounce()
    setInput('insert-link-search', '项目')
    await waitDebounce()
    expect(element('[data-test="insert-link-shared-empty"]').textContent).toContain(
      '没有匹配的公开笔记',
    )
    rejectStale?.(new ApiError('network', 'apiErrors.network', '过期错误', null))
    await flushPromises()
    expect(document.querySelector('[data-test="insert-link-shared-error"]')).toBeNull()
    wrapper.unmount()
  })

  it('超过 20 条自己的笔记显示上限提示，空结果时键盘无动作，移动端圆角为 0 且关闭入口可用', async () => {
    display.smAndDown = true
    const baseNote = ownNotes[0]
    if (baseNote === undefined) {
      throw new Error('缺少测试笔记')
    }
    const manyNotes = Array.from({ length: 21 }, (_, index) => ({
      ...baseNote,
      id: index + 1,
      title: `笔记${String(index + 1)}`,
      position: index,
    }))
    mocks.listShared.mockResolvedValue(sharedPage([]))
    const wrapper = await mountDialog('', manyNotes)
    expect(document.querySelector('[data-test="insert-link-own-limit"]')).not.toBeNull()
    expect(element('[data-test="insert-link-dialog"]').className).toContain('rounded-0')
    element('[data-test="insert-link-dialog"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
    )
    expect(wrapper.emitted('insert')).toBeUndefined()

    setInput('insert-link-search', '完全不存在')
    await waitDebounce()
    const search = input('insert-link-search')
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-empty"]')).not.toBeNull()

    element('[aria-label="关闭"]').click()
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')).toContainEqual([false])
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    element('.v-card-actions .v-btn').click()
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')?.filter((event) => event[0] === false).length).toBe(
      2,
    )
    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it('公开候选排除自己的公开笔记，未选中字段关联提示，选中后焦点回到搜索框', async () => {
    const ownPublic = {
      ...sharedNote,
      id: 1,
      title: '项目决策记录',
      author: { id: 1, username: 'alice' },
    }
    const ownByUsername = {
      ...sharedNote,
      id: 99,
      title: '自己的公开',
      author: { id: 1, username: 'alice' },
    }
    mocks.listShared.mockResolvedValueOnce(sharedPage([ownPublic, ownByUsername, sharedNote]))
    const wrapper = await mountDialog()
    useAuthStore().me = { id: 1, username: 'alice' }
    expect(input('insert-link-alias').getAttribute('aria-describedby')).toBe(
      'insert-link-select-first',
    )
    expect(document.getElementById('insert-link-select-first')).not.toBeNull()

    setInput('insert-link-search', '公开')
    await waitDebounce()
    expect(document.querySelector('[data-test="insert-link-item-shared-1"]')).toBeNull()
    expect(document.querySelector('[data-test="insert-link-item-shared-99"]')).toBeNull()
    expect(document.querySelector('[data-test="insert-link-item-shared-11"]')).not.toBeNull()

    setInput('insert-link-search', '')
    await nextTick()
    const item = element('[data-test="insert-link-item-own-1"]')
    item.focus()
    item.click()
    await nextTick()
    expect(document.activeElement).toBe(input('insert-link-search'))
    expect(input('insert-link-alias').getAttribute('aria-describedby')).toBeNull()
    wrapper.unmount()
  })

  it('关闭对话框时中止进行中的公开请求，取消后不写入错误', async () => {
    let rejectRequest: ((error: unknown) => void) | undefined
    mocks.listShared.mockReturnValueOnce(
      new Promise<SharedNotePage>((_resolve, reject) => {
        rejectRequest = reject
      }),
    )
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    const options = mocks.listShared.mock.calls.at(-1)?.[1] as { signal?: AbortSignal } | undefined
    expect(options?.signal?.aborted).toBe(false)
    await wrapper.setProps({ modelValue: false })
    await flushPromises()
    expect(options?.signal?.aborted).toBe(true)
    rejectRequest?.(new ApiError('network', 'apiErrors.network', '已取消', null))
    await flushPromises()
    expect(document.querySelector('[data-test="insert-link-shared-error"]')).toBeNull()
    wrapper.unmount()
  })

  it('双击自己的笔记直接插入并关闭', async () => {
    const wrapper = await mountDialog()
    element('[data-test="insert-link-item-own-2"]').dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true }),
    )
    await flushPromises()
    expect(wrapper.emitted('insert')).toEqual([['[[会议清单]]']])
    wrapper.unmount()
  })

  it('选中笔记自动回填路径与别名，手动修改后切换保留别名并覆盖路径', async () => {
    const notes: Note[] = [
      { ...at(ownNotes, 0), id: 1, title: '项目决策记录', folder_id: 2 },
      { ...at(ownNotes, 1), id: 2, title: '会议清单', folder_id: 1 },
    ]
    mocks.listFolders.mockResolvedValueOnce([
      {
        id: 1,
        parent_id: null,
        name: '工作',
        position: 0,
        created_at: '2026-12-01T08:00:00Z',
        updated_at: '2026-12-01T08:00:00Z',
      },
      {
        id: 2,
        parent_id: 1,
        name: '子目录',
        position: 0,
        created_at: '2026-12-01T08:00:00Z',
        updated_at: '2026-12-01T08:00:00Z',
      },
    ])
    const wrapper = await mountDialog('', notes)
    await useNotesStore().fetchFolders()
    await flushPromises()

    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    expect(input('insert-link-path').value).toBe('工作/子目录')
    expect(input('insert-link-alias').value).toBe('项目决策记录')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[工作/子目录/项目决策记录]]',
    )

    element('[data-test="insert-link-item-own-2"]').click()
    await flushPromises()
    expect(input('insert-link-path').value).toBe('工作')
    expect(input('insert-link-alias').value).toBe('会议清单')

    setInput('insert-link-alias', '自定义别名')
    setInput('insert-link-path', '手动/路径')
    await nextTick()
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    expect(input('insert-link-path').value).toBe('工作/子目录')
    expect(input('insert-link-alias').value).toBe('自定义别名')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[工作/子目录/项目决策记录|自定义别名]]',
    )
    wrapper.unmount()
  })

  it('公开笔记回填共享路径，加载失败展示可手动填写的路径提示', async () => {
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getSharedFolders.mockResolvedValueOnce([
      { id: 11, title: '公开笔记', username: 'bob', folder_path: ['公开', '文档'] },
    ])
    mocks.getShared.mockResolvedValueOnce({
      ...sharedNote,
      content_md: '',
      resolved_plugins: {},
    })
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    expect(input('insert-link-path').value).toBe('公开/文档')
    expect(input('insert-link-alias').value).toBe('公开笔记')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[@bob/公开/文档/公开笔记]]',
    )
    wrapper.unmount()

    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getSharedFolders.mockRejectedValueOnce(
      new ApiError('network', 'errors.net', '失败', null),
    )
    const failedWrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    expect(document.body.textContent).toContain('文件夹路径加载失败，可手动填写')
    failedWrapper.unmount()
  })

  it('小节与块 ID 联想选中笔记正文，支持过滤、点击、状态与错误重试', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: [
          '# 总览',
          '',
          '## 小节',
          '',
          '段落内容 ^b1',
          '',
          '## 小节',
          '',
          '另一段 ^b2',
        ].join('\n'),
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()

    const anchorInput = input('insert-link-anchor')
    anchorInput.focus()
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    await flushPromises()
    expect(document.querySelector('[data-test="insert-link-anchor-menu"]')).not.toBeNull()
    expect(document.body.textContent).toContain('H1')
    expect(document.body.textContent).not.toContain('重复 ×2')
    expect(element('[data-test="insert-link-anchor-option-1"]').textContent).toContain('第 1 个')
    expect(element('[data-test="insert-link-anchor-option-2"]').textContent).toContain('第 2 个')
    element('[data-test="insert-link-anchor-option-0"]').click()
    await nextTick()
    expect(input('insert-link-anchor').value).toBe('总览')
    expect(wrapper.emitted('insert')).toBeUndefined()

    const anchorAfter = input('insert-link-anchor')
    anchorAfter.focus()
    anchorAfter.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    setInput('insert-link-anchor', '#小节')
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-anchor-suggest-state"]')).toBeNull()
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-0"]')?.textContent,
    ).toContain('小节')
    setInput('insert-link-anchor', '不存在')
    await nextTick()
    expect(element('[data-test="insert-link-anchor-suggest-state"]').textContent).toContain(
      '无匹配建议',
    )
    expect(input('insert-link-alias').value).toBe('项目决策记录')
    const anchorInputAgain = input('insert-link-anchor')
    anchorInputAgain.focus()
    anchorInputAgain.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    setInput('insert-link-anchor', '小节')
    await nextTick()
    element('[data-test="insert-link-anchor-option-0"]').click()
    await nextTick()
    expect(input('insert-link-anchor').value).toBe('小节')

    const blockInput = input('insert-link-block')
    blockInput.focus()
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-block-menu"]')).not.toBeNull()
    expect(document.body.textContent).toContain('^b1')
    expect(document.body.textContent).toContain('段落内容')
    expect(document.body.textContent).not.toContain('^b2')
    setInput('insert-link-block', 'b')
    await nextTick()
    element('[data-test="insert-link-block-option-0"]').click()
    await nextTick()
    expect(input('insert-link-block').value).toBe('b1')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[项目决策记录^b1#小节]]',
    )
    wrapper.unmount()
  })

  it('同名小节逐条联想，选择第 N 个写入 #N 并按序号限定块与再次聚焦游标', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: [
          '# 总览',
          '',
          '## 小节',
          '',
          '第一节块 ^b1',
          '',
          '## 小节',
          '',
          '第二节块 ^b2',
        ].join('\n'),
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()

    const anchorInput = input('insert-link-anchor')
    anchorInput.focus()
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(element('[data-test="insert-link-anchor-option-0"]').textContent).not.toContain('第 ')
    expect(element('[data-test="insert-link-anchor-option-1"]').textContent).toContain('第 1 个')
    expect(element('[data-test="insert-link-anchor-option-2"]').textContent).toContain('第 2 个')

    element('[data-test="insert-link-anchor-option-2"]').click()
    await nextTick()
    expect(input('insert-link-anchor').value).toBe('小节#2')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[项目决策记录#小节#2]]',
    )

    const blockInput = input('insert-link-block')
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.body.textContent).toContain('^b2')
    expect(document.body.textContent).not.toContain('^b1')
    element('[data-test="insert-link-block-option-0"]').click()
    await nextTick()
    expect(input('insert-link-block').value).toBe('b2')
    expect(element('[data-test="insert-link-preview-text"]').textContent).toBe(
      '[[项目决策记录^b2#小节#2]]',
    )

    const anchorAgain = input('insert-link-anchor')
    anchorAgain.focus()
    anchorAgain.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-0"]')?.textContent,
    ).toContain('小节')
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-1"]')?.className,
    ).toContain('insert-link-cursor')

    setInput('insert-link-anchor', '小节#9')
    await nextTick()
    anchorAgain.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    anchorAgain.focus()
    anchorAgain.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-0"]')?.className,
    ).toContain('insert-link-cursor')
    wrapper.unmount()
  })

  it('输入小节后块 ID 联想只包含该小节范围内的块', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: [
          '# 开头',
          '',
          '前置块 ^outside',
          '',
          '## 第一节',
          '',
          '一节块 ^a1',
          '',
          '### 子节',
          '',
          '子节块 ^a2',
          '',
          '## 第二节',
          '',
          '二节块 ^b1',
          '',
          '## 空节',
        ].join('\n'),
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    const blockInput = input('insert-link-block')
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.body.textContent).toContain('^outside')
    expect(document.body.textContent).toContain('^a1')
    expect(document.body.textContent).toContain('^b1')

    setInput('insert-link-anchor', '第一节')
    await nextTick()
    expect(document.body.textContent).toContain('^a1')
    expect(document.body.textContent).toContain('^a2')
    expect(document.body.textContent).not.toContain('^outside')
    expect(document.body.textContent).not.toContain('^b1')

    setInput('insert-link-anchor', '第二节')
    await nextTick()
    expect(document.body.textContent).toContain('^b1')
    expect(document.body.textContent).not.toContain('^a1')

    setInput('insert-link-anchor', '空节')
    await nextTick()
    expect(document.body.textContent).toContain('该小节没有块标记，可手动输入')
    expect(document.querySelector('[data-test="insert-link-block-option-0"]')).toBeNull()

    setInput('insert-link-anchor', '不存在')
    await nextTick()
    expect(element('[data-test="insert-link-block-suggest-state"]').textContent).toContain(
      '未找到小节“不存在”，无法联想块 ID',
    )
    expect(document.querySelector('[data-test="insert-link-block-option-0"]')).toBeNull()

    setInput('insert-link-anchor', '')
    await nextTick()
    expect(document.body.textContent).toContain('^outside')
    wrapper.unmount()
  })

  it('公开正文异步加载后展示建议，回车先选建议再插入链接', async () => {
    let resolveDetail: ((detail: SharedNoteDetail) => void) | undefined
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getShared.mockReturnValueOnce(
      new Promise<SharedNoteDetail>((resolve) => {
        resolveDetail = resolve
      }),
    )
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await nextTick()
    const anchorInput = input('insert-link-anchor')
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.body.textContent).toContain('正在读取正文…')
    expect(document.querySelector('[data-test="insert-link-anchor-suggest-state"]')).not.toBeNull()

    resolveDetail?.({
      ...sharedNote,
      content_md: '## 公开小节\n\n内容 ^pb',
      resolved_plugins: {},
      resolved_styles: [],
    })
    await flushPromises()
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-0"]')?.textContent,
    ).toContain('公开小节')
    input('insert-link-anchor').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(input('insert-link-anchor').value).toBe('公开小节')
    expect(wrapper.emitted('insert')).toBeUndefined()

    input('insert-link-anchor').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await flushPromises()
    expect(wrapper.emitted('insert')?.at(-1)).toEqual(['[[@bob/公开笔记#公开小节]]'])
    wrapper.unmount()
  })

  it('建议菜单支持方向键游标与 Esc 关闭，无匹配时回车使用手动输入插入', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: '# 一\n## 二',
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    const anchorInput = input('insert-link-anchor')
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(anchorInput.getAttribute('aria-expanded')).toBe('true')
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-1"]')?.className,
    ).toContain('insert-link-cursor')
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-0"]')?.className,
    ).toContain('insert-link-cursor')
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(anchorInput.getAttribute('aria-expanded')).toBe('false')

    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    setInput('insert-link-anchor', '不存在')
    await nextTick()
    expect(element('[data-test="insert-link-anchor-suggest-state"]').textContent).toContain(
      '无匹配建议',
    )
    input('insert-link-anchor').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await flushPromises()
    expect(wrapper.emitted('insert')?.at(-1)).toEqual(['[[项目决策记录#不存在]]'])
    wrapper.unmount()
  })

  it('公开正文加载失败展示错误并可重试，路径索引加载中展示进度', async () => {
    let resolveFolders: ((entries: unknown[]) => void) | undefined
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getShared.mockRejectedValueOnce(new ApiError('network', 'errors.net', '正文失败', null))
    mocks.getSharedFolders.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFolders = resolve
      }),
    )
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await nextTick()
    expect(document.querySelector('[aria-label="正在加载文件夹路径…"]')).not.toBeNull()
    resolveFolders?.([{ id: 11, title: '公开笔记', username: 'bob', folder_path: ['公开'] }])
    await flushPromises()
    expect(input('insert-link-path').value).toBe('公开')
    expect(document.body.textContent).toContain('读取正文失败，可手动输入')

    const blockInput = input('insert-link-block')
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    const state = element('[data-test="insert-link-block-suggest-state"]')
    expect(state.textContent).toContain('读取正文失败，可手动输入')
    mocks.getShared.mockResolvedValueOnce({
      ...sharedNote,
      content_md: '段落 ^b1',
      resolved_plugins: {},
    })
    const retryButton = state.querySelector('button')
    if (!(retryButton instanceof HTMLButtonElement)) {
      throw new Error('缺少正文重试按钮')
    }
    retryButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    retryButton.click()
    await flushPromises()
    expect(
      document.querySelector('[data-test="insert-link-block-option-0"]')?.textContent,
    ).toContain('^b1')
    wrapper.unmount()
  })

  it('清除选择复位所有字段与自动填充标记并保留搜索结果', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: '## 小节\n\n段落 ^b1',
      },
    ]
    const wrapper = await mountDialog('', notes)
    setInput('insert-link-search', '项目')
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    setInput('insert-link-alias', '自定义别名')
    setInput('insert-link-path', '手动/路径')
    setInput('insert-link-anchor', '小节')
    setInput('insert-link-block', 'b1')
    wrapper.findComponent(VSwitch).vm.$emit('update:modelValue', true)
    await nextTick()
    expect(element('[data-test="insert-link-preview-text"]').textContent).toContain(
      '![[手动/路径/项目决策记录',
    )

    element('[data-test="insert-link-selected"] button').click()
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-preview"]')).toBeNull()
    expect(element('[data-test="insert-link-selected"]').textContent).toContain('尚未选择')
    expect(input('insert-link-alias').disabled).toBe(true)
    expect(input('insert-link-alias').value).toBe('')
    expect(input('insert-link-anchor').value).toBe('')
    expect(input('insert-link-block').value).toBe('')
    expect(input('insert-link-path').value).toBe('')
    expect(wrapper.findComponent(VSwitch).props('modelValue')).toBe(false)
    expect(wrapper.findComponent(VSwitch).props('disabled')).toBe(true)
    expect(input('insert-link-search').value).toBe('项目')
    expect(document.querySelector('[data-test="insert-link-item-own-1"]')).not.toBeNull()

    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    expect(input('insert-link-alias').value).toBe('项目决策记录')
    expect(input('insert-link-path').value).toBe('')
    wrapper.unmount()
  })

  it('Space 选中高亮建议且不触发插入，菜单关闭时放行空格输入', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: '## 小节\n\n段落 ^b1',
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()

    const anchorInput = input('insert-link-anchor')
    anchorInput.focus()
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-anchor-option-0"]')).not.toBeNull()
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(input('insert-link-anchor').value).toBe('小节')
    expect(wrapper.emitted('insert')).toBeUndefined()
    expect(input('insert-link-anchor').getAttribute('aria-expanded')).toBe('false')

    const plainSpace = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      cancelable: true,
    })
    anchorInput.dispatchEvent(plainSpace)
    expect(plainSpace.defaultPrevented).toBe(false)

    const blockInput = input('insert-link-block')
    blockInput.focus()
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-block-option-0"]')).not.toBeNull()
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(input('insert-link-block').value).toBe('b1')
    expect(wrapper.emitted('insert')).toBeUndefined()
    wrapper.unmount()
  })

  it('带 Ctrl/Meta/Alt 修饰键的 Space 不触发建议选中', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: '## 小节\n\n段落 ^b1',
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    const anchorInput = input('insert-link-anchor')
    anchorInput.focus()
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-anchor-option-0"]')).not.toBeNull()
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const event = new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
        ...modifier,
      })
      anchorInput.dispatchEvent(event)
      await nextTick()
      expect(event.defaultPrevented).toBe(false)
      expect(input('insert-link-anchor').value).toBe('')
    }
    expect(document.querySelector('[data-test="insert-link-anchor-option-0"]')).not.toBeNull()

    const blockInput = input('insert-link-block')
    blockInput.focus()
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-block-option-0"]')).not.toBeNull()
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const event = new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
        ...modifier,
      })
      blockInput.dispatchEvent(event)
      await nextTick()
      expect(event.defaultPrevented).toBe(false)
      expect(input('insert-link-block').value).toBe('')
    }
    wrapper.unmount()
  })

  it('块 ID 输入框支持 Enter 选中建议、无建议时插入与 Meta+Enter 直插', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: '## 小节\n\n段落 ^b1',
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()

    const blockInput = input('insert-link-block')
    blockInput.focus()
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-block-option-0"]')).not.toBeNull()
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(input('insert-link-block').value).toBe('b1')
    expect(wrapper.emitted('insert')).toBeUndefined()

    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await flushPromises()
    expect(wrapper.emitted('insert')?.at(-1)).toEqual(['[[项目决策记录^b1]]'])

    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await flushPromises()
    expect(wrapper.emitted('insert')).toHaveLength(2)
    wrapper.unmount()
  })

  it('Meta+Enter 在建议菜单打开时直接插入而非选中建议', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: '## 小节\n\n段落 ^b1',
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    const anchorInput = input('insert-link-anchor')
    anchorInput.focus()
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-anchor-option-0"]')).not.toBeNull()
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await flushPromises()
    expect(wrapper.emitted('insert')?.at(-1)).toEqual(['[[项目决策记录]]'])
    wrapper.unmount()
  })

  it('联想菜单支持模型更新、宽度分支、重复块与文本过滤及直接状态取值', async () => {
    const notes: Note[] = [
      {
        ...at(ownNotes, 0),
        id: 1,
        title: '项目决策记录',
        content_md: ['## 小节', '', '段落内容 ^dup', '', '另一段 ^dup', '', '第三段 ^b2'].join(
          '\n',
        ),
      },
    ]
    const wrapper = await mountDialog('', notes)
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    const fields = [...document.querySelectorAll<HTMLElement>('.insert-link-suggest-field')]
    Object.defineProperty(at(fields, 0), 'clientWidth', { configurable: true, value: 320 })
    Object.defineProperty(at(fields, 1), 'clientWidth', { configurable: true, value: 360 })

    const anchorInput = input('insert-link-anchor')
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      anchorMenuStatus: string
      blockMenuStatus: string
      anchorFieldRef: unknown
      blockFieldRef: unknown
      anchorMenuOpen: boolean
      blockMenuOpen: boolean
      anchorActiveIndex: number
      blockActiveIndex: number
      openSuggestionMenu: (kind: 'anchor' | 'block') => void
      moveAnchorCursor: (delta: number) => void
      moveBlockCursor: (delta: number) => void
    }
    expect(vm.anchorMenuStatus).toBe('')
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-0"]')?.textContent,
    ).toContain('小节')
    element('[data-test="insert-link-anchor-option-0"]').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    )

    const blockInput = input('insert-link-block')
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await flushPromises()
    expect(vm.blockMenuStatus).toBe('')
    expect(document.body.textContent).toContain('重复 ×2')
    element('[data-test="insert-link-block-option-0"]').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    )
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    )
    await nextTick()
    setInput('insert-link-block', '段落')
    await nextTick()
    expect(element('[data-test="insert-link-block-option-0"]').textContent).toContain('^dup')
    setInput('insert-link-block', '不存在')
    await nextTick()
    expect(element('[data-test="insert-link-block-suggest-state"]').textContent).toContain(
      '无匹配建议',
    )
    setInput('insert-link-block', '')
    await nextTick()

    vm.anchorFieldRef = null
    vm.blockFieldRef = null
    vm.openSuggestionMenu('anchor')
    vm.openSuggestionMenu('block')
    vm.anchorMenuOpen = true
    vm.blockMenuOpen = true
    vm.anchorActiveIndex = -1
    vm.moveAnchorCursor(1)
    expect(vm.anchorActiveIndex).toBe(0)
    vm.anchorActiveIndex = -1
    vm.moveAnchorCursor(-1)
    expect(vm.anchorActiveIndex).toBe(0)
    vm.blockActiveIndex = -1
    vm.moveBlockCursor(1)
    expect(vm.blockActiveIndex).toBe(0)
    vm.blockActiveIndex = -1
    vm.moveBlockCursor(-1)
    expect(vm.blockActiveIndex).toBe(1)

    const menus = wrapper.findAllComponents(VMenu)
    menus[0]?.vm.$emit('update:modelValue', false)
    menus[1]?.vm.$emit('update:modelValue', false)
    await nextTick()
    wrapper.unmount()
  })

  it('空正文笔记的联想菜单展示空态，光标无动作，Esc 关闭与重开安全', async () => {
    const wrapper = await mountDialog()
    const vm = wrapper.vm as unknown as {
      retrySelectedContent: () => void
      openSuggestionMenu: (kind: 'anchor' | 'block') => void
    }
    vm.retrySelectedContent()
    vm.openSuggestionMenu('anchor')

    element('[data-test="insert-link-item-own-3"]').click()
    await flushPromises()
    const anchorInput = input('insert-link-anchor')
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await flushPromises()
    expect(element('[data-test="insert-link-anchor-suggest-state"]').textContent).toContain(
      '目标笔记没有小节标题',
    )
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(anchorInput.getAttribute('aria-expanded')).toBe('false')
    // 已关闭菜单再按 Esc 直接返回，方向键可重新打开菜单。
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    anchorInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(anchorInput.getAttribute('aria-expanded')).toBe('true')

    const blockInput = input('insert-link-block')
    blockInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await flushPromises()
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(blockInput.getAttribute('aria-expanded')).toBe('false')
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    blockInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(blockInput.getAttribute('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('公开正文加载失败时锚点菜单展示错误并可重试', async () => {
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getShared.mockRejectedValueOnce(new ApiError('network', 'errors.net', '正文失败', null))
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()

    const anchorInput = input('insert-link-anchor')
    anchorInput.dispatchEvent(new Event('focus', { bubbles: true }))
    await flushPromises()
    const state = element('[data-test="insert-link-anchor-suggest-state"]')
    expect(state.getAttribute('role')).toBe('alert')
    expect(state.textContent).toContain('读取正文失败')
    const retry = state.querySelector('button')
    if (!(retry instanceof HTMLButtonElement)) {
      throw new Error('缺少锚点错误重试按钮')
    }
    retry.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    mocks.getShared.mockResolvedValueOnce({
      ...sharedNote,
      content_md: '## 重试小节',
      resolved_plugins: {},
    })
    retry.click()
    await flushPromises()
    expect(
      document.querySelector('[data-test="insert-link-anchor-option-0"]')?.textContent,
    ).toContain('重试小节')
    wrapper.unmount()
  })

  it('切换选择后忽略迟到的公开正文成功与失败结果', async () => {
    const pendingSuccess = deferred<SharedNoteDetail>()
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getShared.mockReturnValueOnce(pendingSuccess.promise)
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    setInput('insert-link-search', '')
    await nextTick()
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    pendingSuccess.resolve({
      ...sharedNote,
      content_md: '## 迟到小节',
      resolved_plugins: {},
      resolved_styles: [],
    })
    await flushPromises()
    expect(wrapper.emitted('insert')).toBeUndefined()
    wrapper.unmount()

    const pendingFail = deferred<SharedNoteDetail>()
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getShared.mockReturnValueOnce(pendingFail.promise)
    const failed = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    setInput('insert-link-search', '')
    await nextTick()
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    pendingFail.reject(new ApiError('network', 'errors.net', '迟到失败', null))
    await flushPromises()
    expect(document.body.textContent).not.toContain('读取正文失败')
    failed.unmount()
  })

  it('手动修改路径后自动填充既不覆盖也不提示失败', async () => {
    let resolveFolders: ((entries: unknown[]) => void) | undefined
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getSharedFolders.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFolders = resolve
      }),
    )
    const wrapper = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    setInput('insert-link-path', '手动路径')
    await nextTick()
    resolveFolders?.([{ id: 11, title: '公开笔记', username: 'bob', folder_path: ['公开'] }])
    await flushPromises()
    expect(input('insert-link-path').value).toBe('手动路径')
    wrapper.unmount()

    let rejectFolders: ((reason?: unknown) => void) | undefined
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getSharedFolders.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectFolders = reject
      }),
    )
    const failed = await mountDialog()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    setInput('insert-link-path', '手动路径二')
    await nextTick()
    rejectFolders?.(new ApiError('network', 'errors.net', '失败', null))
    await flushPromises()
    expect(input('insert-link-path').value).toBe('手动路径二')
    expect(document.body.textContent).not.toContain('文件夹路径加载失败')
    failed.unmount()
  })

  it('已有共享路径索引时直接回填，索引已成功但不含路径时不重复请求', async () => {
    mocks.getSharedFolders.mockResolvedValueOnce([
      { id: 11, title: '公开笔记', username: 'bob', folder_path: ['公开', '文档'] },
    ])
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    const wrapper = await mountDialog()
    await useNotesStore().fetchSharedFolders()
    await flushPromises()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    expect(input('insert-link-path').value).toBe('公开/文档')
    expect(mocks.getSharedFolders).toHaveBeenCalledTimes(1)
    wrapper.unmount()

    mocks.getSharedFolders.mockResolvedValueOnce([])
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    const noPath = await mountDialog()
    await useNotesStore().fetchSharedFolders()
    await flushPromises()
    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    expect(input('insert-link-path').value).toBe('')
    expect(mocks.getSharedFolders).toHaveBeenCalledTimes(2)
    noPath.unmount()
  })

  it('未选择时打开联想菜单无动作，未命中本地的正文与过期路径索引安全降级', async () => {
    let resolveFolders: ((entries: unknown[]) => void) | undefined
    mocks.listShared.mockResolvedValueOnce(sharedPage([sharedNote]))
    mocks.getSharedFolders.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFolders = resolve
      }),
    )
    const wrapper = await mountDialog()
    const vm = wrapper.vm as unknown as {
      openSuggestionMenu: (kind: 'anchor' | 'block') => void
      loadCandidateContent: (
        candidate: {
          key: string
          kind: 'own' | 'shared'
          id: number
          title: string
          subtitle: string
          username: string | null
          duplicateCount: number
        },
        token: number,
      ) => Promise<void>
    }
    vm.openSuggestionMenu('anchor')
    await vm.loadCandidateContent(
      {
        key: 'own-999',
        kind: 'own',
        id: 999,
        title: '不存在',
        subtitle: '',
        username: null,
        duplicateCount: 0,
      },
      0,
    )

    setInput('insert-link-search', '公开')
    await waitDebounce()
    element('[data-test="insert-link-item-shared-11"]').click()
    await flushPromises()
    setInput('insert-link-search', '')
    await nextTick()
    element('[data-test="insert-link-item-own-1"]').click()
    await flushPromises()
    resolveFolders?.([{ id: 11, title: '公开笔记', username: 'bob', folder_path: ['公开'] }])
    await flushPromises()
    expect(input('insert-link-path').value).toBe('')
    wrapper.unmount()
  })
})
