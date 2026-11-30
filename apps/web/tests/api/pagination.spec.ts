import { beforeEach, describe, expect, it } from 'vitest'

import { MAX_PAGES, fetchAllPages, type PaginatedPage } from '@/api/pagination'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('api/pagination')
  void allure.layer('unit')
  void allure.severity('normal')
})

/** 构造按 URL 查表的假分页加载器，同时记录每次请求的 url 与 first 标记。 */
function createLoader(pages: ReadonlyMap<string, PaginatedPage<string>>): {
  calls: { url: string; first: boolean }[]
  loadPage: (url: string, first: boolean) => Promise<PaginatedPage<string>>
} {
  const calls: { url: string; first: boolean }[] = []
  return {
    calls,
    loadPage: (url: string, first: boolean): Promise<PaginatedPage<string>> => {
      calls.push({ url, first })
      return Promise.resolve(pages.get(url) ?? { results: [], next: null })
    },
  }
}

describe('fetchAllPages', () => {
  it('从首页开始跟随 next 游标追加全部条目，并只在首页标记 first', async () => {
    const { calls, loadPage } = createLoader(
      new Map<string, PaginatedPage<string>>([
        ['/items/', { results: ['a', 'b'], next: '/items/?page=2' }],
        ['/items/?page=2', { results: ['c'], next: null }],
      ]),
    )

    await expect(fetchAllPages('/items/', loadPage)).resolves.toEqual(['a', 'b', 'c'])
    expect(calls).toEqual([
      { url: '/items/', first: true },
      { url: '/items/?page=2', first: false },
    ])
  })

  it('首页游标为空时只请求一次并返回空数组', async () => {
    let requested = 0
    const loadPage = (): Promise<PaginatedPage<number>> => {
      requested += 1
      return Promise.resolve({ results: [] })
    }

    await expect(fetchAllPages('/items/', loadPage)).resolves.toEqual([])
    expect(requested).toBe(1)
  })

  it('跨域的绝对 next 视为无下一页，不再发请求', async () => {
    // 接口文档的分页示例指向示例域名，浏览器无法解析，跟随只会得到网络错误。
    const { calls, loadPage } = createLoader(
      new Map<string, PaginatedPage<string>>([
        ['/items/', { results: ['a'], next: 'http://api.example.org/accounts/?page=4' }],
        ['http://api.example.org/accounts/?page=4', { results: ['b'], next: null }],
      ]),
    )

    await expect(fetchAllPages('/items/', loadPage)).resolves.toEqual(['a'])
    expect(calls).toEqual([{ url: '/items/', first: true }])
  })

  it('同源的绝对 next 继续跟随', async () => {
    const sameOrigin = `${window.location.origin}/items/?page=2`
    const { calls, loadPage } = createLoader(
      new Map<string, PaginatedPage<string>>([
        ['/items/', { results: ['a'], next: sameOrigin }],
        [sameOrigin, { results: ['b'], next: null }],
      ]),
    )

    await expect(fetchAllPages('/items/', loadPage)).resolves.toEqual(['a', 'b'])
    expect(calls).toEqual([
      { url: '/items/', first: true },
      { url: sameOrigin, first: false },
    ])
  })

  it('无法解析的 next 视为无下一页', async () => {
    const { calls, loadPage } = createLoader(
      new Map<string, PaginatedPage<string>>([
        ['/items/', { results: ['a'], next: 'http://exa mple.org/items/?page=2' }],
      ]),
    )

    await expect(fetchAllPages('/items/', loadPage)).resolves.toEqual(['a'])
    expect(calls).toEqual([{ url: '/items/', first: true }])
  })

  it('next 与已访问地址重复时立即停止，避免游标成环', async () => {
    const { calls, loadPage } = createLoader(
      new Map<string, PaginatedPage<string>>([
        ['/items/', { results: ['a'], next: '/items/?page=2' }],
        ['/items/?page=2', { results: ['b'], next: '/items/' }],
      ]),
    )

    await expect(fetchAllPages('/items/', loadPage)).resolves.toEqual(['a', 'b'])
    expect(calls.map((call) => call.url)).toEqual(['/items/', '/items/?page=2'])
  })

  it('页数达到上限时停止继续跟随游标', async () => {
    let requested = 0
    const loadPage = (url: string): Promise<PaginatedPage<number>> => {
      requested += 1
      const page = Number(new URL(url, window.location.origin).searchParams.get('page') ?? '1')
      return Promise.resolve({ results: [page], next: `/items/?page=${String(page + 1)}` })
    }

    const items = await fetchAllPages('/items/', loadPage)

    expect(items).toHaveLength(MAX_PAGES)
    expect(requested).toBe(MAX_PAGES)
  })
})
