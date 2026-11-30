/** 分页信封的最小结构：条目数组与服务端给出的下一页游标。 */
export interface PaginatedPage<T> {
  readonly results: readonly T[]
  readonly next?: string | null
}

/** 单次分页最多跟随的页数，防御异常服务端返回无限游标链造成请求风暴。 */
export const MAX_PAGES = 100

/**
 * 判断服务端给出的游标是否可以继续跟随。
 *
 * 只接受相对地址与同源绝对地址：跨域游标（例如接口文档里指向示例域名的假地址）
 * 在浏览器里既解析不到也拿不到响应，继续请求只会得到网络错误，因此视为没有下一页。
 * 无法解析的游标同样视为没有下一页。
 */
function isFollowableCursor(next: string, origin: string): boolean {
  try {
    return new URL(next, origin).origin === new URL(origin).origin
  } catch {
    return false
  }
}

/**
 * 跟随服务端游标把全部分页取完。
 *
 * `firstUrl` 是首页地址；`loadPage` 的第二个参数标记当前是否为首页，让调用方只在
 * 首页附加筛选参数——后续游标已经带着参数，重复拼接会改变查询语义。
 *
 * 遇到以下游标时停止分页并返回已取到的条目：游标缺失、游标跨域或非法、
 * 游标与已访问地址重复（防环）、或页数达到 `MAX_PAGES` 上限。
 */
export async function fetchAllPages<T>(
  firstUrl: string,
  loadPage: (url: string, first: boolean) => Promise<PaginatedPage<T>>,
): Promise<T[]> {
  const items: T[] = []
  const origin = globalThis.location.origin
  const visited = new Set<string>([firstUrl])
  let url = firstUrl
  let first = true
  for (;;) {
    const page = await loadPage(url, first)
    items.push(...page.results)
    first = false
    const next = page.next ?? null
    if (
      next === null ||
      visited.size >= MAX_PAGES ||
      visited.has(next) ||
      !isFollowableCursor(next, origin)
    ) {
      break
    }
    visited.add(next)
    url = next
  }
  return items
}
