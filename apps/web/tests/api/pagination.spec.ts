import { beforeEach, describe, expect, it } from 'vitest'

import { fetchAllPages, type PaginatedPage } from '@/api/pagination'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('api/pagination')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('fetchAllPages', () => {
  it('从首页开始跟随 next 游标追加全部条目，并只在首页标记 first', async () => {
    const pages = new Map<string, PaginatedPage<string>>([
      ['/items/', { results: ['a', 'b'], next: '/items/?page=2' }],
      ['/items/?page=2', { results: ['c'], next: null }],
    ])
    const calls: { url: string; first: boolean }[] = []
    const loadPage = (url: string, first: boolean): Promise<PaginatedPage<string>> => {
      calls.push({ url, first })
      return Promise.resolve(pages.get(url) ?? { results: [], next: null })
    }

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
})
