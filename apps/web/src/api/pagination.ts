/** 分页信封的最小结构：条目数组与服务端给出的下一页游标。 */
export interface PaginatedPage<T> {
  readonly results: readonly T[]
  readonly next?: string | null
}

/**
 * 跟随服务端游标把全部分页取完。
 *
 * `firstUrl` 是首页地址；`loadPage` 的第二个参数标记当前是否为首页，让调用方只在
 * 首页附加筛选参数——后续游标已经带着参数，重复拼接会改变查询语义。
 */
export async function fetchAllPages<T>(
  firstUrl: string,
  loadPage: (url: string, first: boolean) => Promise<PaginatedPage<T>>,
): Promise<T[]> {
  const items: T[] = []
  let url: string | null = firstUrl
  let first = true
  while (url !== null) {
    const page = await loadPage(url, first)
    items.push(...page.results)
    url = page.next ?? null
    first = false
  }
  return items
}
