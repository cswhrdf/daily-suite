import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { VDialog } from 'vuetify/components'

import { ApiError } from '@/api/errors'
import type { SearchResponse } from '@/api/search'
import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import { useUiStore } from '@/stores/ui'

import { searchNoteFixture, searchResponseFixture } from '../fixtures/dashboard'
import { copyMarkdownNoteFixtures } from '../fixtures/entities'
beforeEach(() => {
  void allure.epic('聚合与搜索')
  void allure.feature('components/GlobalSearch')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({ search: vi.fn(), push: vi.fn() }))
const display = vi.hoisted(() => ({ smAndDown: false }))

vi.mock('@/api/search', () => ({ search: mocks.search }))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, useRouter: () => ({ push: mocks.push }) }
})
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({ smAndDown: display.smAndDown, mdAndUp: !display.smAndDown }),
  }
})

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function setInput(value: string): void {
  const input = document.querySelector<HTMLInputElement>('[data-test="global-search-input"] input')
  if (input === null) {
    throw new Error('找不到全局搜索输入框')
  }
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  display.smAndDown = false
  document.body.innerHTML = ''
  mocks.search.mockReset()
  mocks.push.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('GlobalSearchDialog', () => {
  it('快速输入只请求最后一次，并取消旧请求、忽略晚到的过期结果', async () => {
    const first = deferred<SearchResponse>()
    const second = deferred<SearchResponse>()
    mocks.search.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = mount(GlobalSearchDialog, {
      props: { modelValue: true },
      attachTo: document.body,
    })
    await flushPromises()

    setInput('采')
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.search).not.toHaveBeenCalled()
    setInput('采购')
    await vi.advanceTimersByTimeAsync(299)
    expect(mocks.search).not.toHaveBeenCalled()
    setInput('采购清单')
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.search).toHaveBeenCalledTimes(1)
    expect(mocks.search.mock.calls[0]?.[0]).toEqual({ q: '采购清单' })

    setInput('维修')
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.search).toHaveBeenCalledTimes(2)
    const firstSignal = mocks.search.mock.calls[0]?.[1] as AbortSignal
    expect(firstSignal.aborted).toBe(true)

    second.resolve(searchResponseFixture(searchNoteFixture(20, '最新结果')))
    await flushPromises()
    expect(document.body.textContent).toContain('最新结果')
    first.resolve(searchResponseFixture(searchNoteFixture(10, '过期结果')))
    await flushPromises()
    expect(document.body.textContent).not.toContain('过期结果')
    expect(document.body.textContent).toContain('最新结果')
    wrapper.unmount()
  })

  it('便签结果关闭搜索并携带标题打开抽屉，不执行路由跳转', async () => {
    mocks.search.mockResolvedValue(searchResponseFixture(searchNoteFixture(20, '采购清单')))
    const wrapper = mount(GlobalSearchDialog, {
      props: { modelValue: true },
      attachTo: document.body,
    })
    await flushPromises()
    setInput('采购')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    const result = document.querySelector<HTMLElement>('[data-test="search-result-note-20"]')
    expect(result).not.toBeNull()

    result?.click()
    await flushPromises()
    const uiStore = useUiStore()

    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    expect(uiStore.stickyNoteDrawerOpen).toBe(true)
    expect(uiStore.stickyNoteIntent).toEqual({ search: '采购清单' })
    expect(mocks.push).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('四组结果按便签、笔记、待办、日程顺序展示，笔记选中后跳转深链', async () => {
    const response = searchResponseFixture()
    const untitled = { ...searchNoteFixture(21, '  '), content: '  正文定位  ' }
    const queryFallback = { ...searchNoteFixture(22, ''), content: ' ' }
    response.sticky_notes = {
      items: [searchNoteFixture(20, '采购清单'), untitled, queryFallback],
      total: 3,
    }
    const markdownNote = copyMarkdownNoteFixtures()[0]
    if (markdownNote === undefined) {
      throw new Error('缺少 Markdown 笔记夹具')
    }
    response.notes = { items: [markdownNote], total: 1 }
    const todo = response.todos.items[0]
    if (todo === undefined) {
      throw new Error('缺少搜索待办夹具')
    }
    response.todos = { items: [{ ...todo, due_at: null }], total: 1 }
    mocks.search.mockResolvedValue(response)
    const wrapper = mount(GlobalSearchDialog, {
      props: { modelValue: true },
      attachTo: document.body,
    })
    await flushPromises()
    setInput('  采购  ')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    // 便签分组标题走 memos，笔记分组标题走 notes，四个分组按固定顺序渲染。
    const headings = [...document.querySelectorAll('.global-search-group-heading h3')].map(
      (heading) => heading.textContent,
    )
    expect(headings).toEqual(['便签', '笔记', '待办', '日程'])

    expect(document.querySelector('[data-test="search-result-note-21"]')?.textContent).toContain(
      '无标题便签',
    )
    expect(document.querySelector('[data-test="search-result-todo-1"]')?.textContent).toContain(
      '未开始',
    )
    expect(document.querySelector('[data-test="search-result-event-1"]')).not.toBeNull()
    expect(document.body.textContent).toContain('3 条')

    // 笔记结果展示标题与纯文本正文摘要，点击后跳到笔记页深链。
    const noteResult = document.querySelector('[data-test="search-result-md-note-1"]')
    expect(noteResult?.textContent).toContain('项目决策记录')
    expect(noteResult?.textContent).toContain('决策 采用 Markdown 保存。')

    document.querySelector<HTMLElement>('[data-test="search-result-todo-1"]')?.click()
    expect(mocks.push).toHaveBeenLastCalledWith({ path: '/todos', query: { todo: '1' } })
    document.querySelector<HTMLElement>('[data-test="search-result-event-1"]')?.click()
    expect(mocks.push).toHaveBeenLastCalledWith({
      path: '/calendar',
      query: { date: '2026-11-28', view: 'day' },
    })
    document.querySelector<HTMLElement>('[data-test="search-result-md-note-1"]')?.click()
    expect(mocks.push).toHaveBeenLastCalledWith({ path: '/notes', query: { note: '1' } })
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])

    const exposed = wrapper.vm as unknown as {
      selectResult: (item: { key: string; icon: string; title: string; subtitle: string }) => void
    }
    exposed.selectResult({ key: 'unknown', icon: '', title: '未知', subtitle: '' })
    expect(mocks.push).toHaveBeenCalledTimes(3)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it('空结果显示关键词，失败可立即重试，短词重试直接忽略', async () => {
    const empty = searchResponseFixture()
    empty.sticky_notes = { items: [], total: 0 }
    empty.todos = { items: [], total: 0 }
    empty.events = { items: [], total: 0 }
    mocks.search
      .mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '搜索失败', null))
      .mockResolvedValueOnce(empty)
    const wrapper = mount(GlobalSearchDialog, {
      props: { modelValue: true },
      attachTo: document.body,
    })
    await flushPromises()
    setInput('采购')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(document.body.textContent).toContain('搜索失败')

    document.querySelector<HTMLButtonElement>('.app-error-state button')?.click()
    await flushPromises()
    expect(mocks.search).toHaveBeenCalledTimes(2)
    expect(document.body.textContent).toContain('没有找到')
    expect(document.body.textContent).toContain('采购')

    const exposed = wrapper.vm as unknown as { retry: () => void }
    setInput('采')
    exposed.retry()
    expect(mocks.search).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('旧请求失败不覆盖新结果，关闭和卸载会取消防抖与网络请求', async () => {
    const stale = deferred<SearchResponse>()
    const latest = deferred<SearchResponse>()
    mocks.search.mockReturnValueOnce(stale.promise).mockReturnValueOnce(latest.promise)
    const wrapper = mount(GlobalSearchDialog, {
      props: { modelValue: true },
      attachTo: document.body,
    })
    await flushPromises()
    setInput('采购')
    await vi.advanceTimersByTimeAsync(300)
    setInput('维修')
    await vi.advanceTimersByTimeAsync(300)
    latest.resolve(searchResponseFixture(searchNoteFixture(20, '新结果')))
    await flushPromises()
    stale.reject(new ApiError('network', 'apiErrors.network', '旧失败', null))
    await flushPromises()
    expect(document.body.textContent).not.toContain('旧失败')
    expect(document.body.textContent).toContain('新结果')

    setInput('待取消')
    await wrapper.setProps({ modelValue: false })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.search).toHaveBeenCalledTimes(2)

    await wrapper.setProps({ modelValue: true })
    const pending = deferred<SearchResponse>()
    mocks.search.mockReturnValueOnce(pending.promise)
    setInput('网络请求')
    await vi.advanceTimersByTimeAsync(300)
    const signal = mocks.search.mock.calls.at(-1)?.[1] as AbortSignal | undefined
    expect(mocks.search).toHaveBeenCalledTimes(3)
    wrapper.unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('进入对话框后聚焦输入框，移动端使用全屏无圆角样式', async () => {
    display.smAndDown = true
    const wrapper = mount(GlobalSearchDialog, {
      props: { modelValue: true },
      attachTo: document.body,
    })
    await flushPromises()
    const dialog = wrapper.findComponent(VDialog)
    expect(dialog.props('fullscreen')).toBe(true)
    // VDialog 不暴露 rounded，圆角落在内部 v-card 上，只能断言真实渲染结果。
    const overlay = document.querySelector<HTMLElement>('.v-overlay.v-dialog')
    expect(overlay?.classList.contains('v-dialog--fullscreen')).toBe(true)
    const card = document.querySelector<HTMLElement>('.v-overlay__content .v-card')
    expect(card?.classList.contains('rounded-0')).toBe(true)
    const input = document.querySelector<HTMLInputElement>(
      '[data-test="global-search-input"] input',
    )
    if (input === null) {
      throw new Error('找不到搜索输入框')
    }
    const focus = vi.spyOn(input, 'focus')
    dialog.vm.$emit('afterEnter')
    await flushPromises()
    expect(focus).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('对话框关闭回调与关闭按钮都向上转发 v-model 为 false', async () => {
    const wrapper = mount(GlobalSearchDialog, {
      props: { modelValue: true },
      attachTo: document.body,
    })
    await flushPromises()
    wrapper.findComponent(VDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])

    document.querySelector<HTMLButtonElement>('button[aria-label="关闭全局搜索"]')?.click()
    await nextTick()
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    wrapper.unmount()
  })
})
