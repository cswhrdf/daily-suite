import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SearchResponse } from '@/api/search'
import GlobalSearchDialog from '@/components/global/GlobalSearchDialog.vue'
import { useUiStore } from '@/stores/ui'

import { searchNoteFixture, searchResponseFixture } from '../fixtures/dashboard'

const mocks = vi.hoisted(() => ({ search: vi.fn(), push: vi.fn() }))

vi.mock('@/api/search', () => ({ search: mocks.search }))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, useRouter: () => ({ push: mocks.push }) }
})
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({ smAndDown: false, mdAndUp: true }),
  }
})

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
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
})
