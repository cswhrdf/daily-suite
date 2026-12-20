import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { VDialog, VSwitch } from 'vuetify/components'

import { ApiError } from '@/api/errors'
import type { Note, SharedNote, SharedNotePage } from '@/api/notes'
import InsertNoteLinkDialog from '@/components/notes/InsertNoteLinkDialog.vue'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listShared: vi.fn(),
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
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  copyShared: vi.fn(),
}))
vi.mock('@/api/folders', () => ({
  list: vi.fn(),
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
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    await nextTick()
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(document.querySelector('[data-test="insert-link-preview-text"]')?.textContent).toBe(
      '[[项目决策记录|初始]]',
    )
    element('[data-test="insert-link-submit"]').click()
    await flushPromises()
    expect(wrapper.emitted('insert')).toEqual([['[[项目决策记录|初始]]']])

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
})
