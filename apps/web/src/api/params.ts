/** 查询参数可接受的原始取值；`undefined` 与 `null` 都表示「不传」。 */
export type QueryValue = string | number | boolean | null | undefined

/**
 * 丢弃 `undefined` 与 `null` 后返回查询参数对象。
 *
 * 空字符串属于显式取值，是否省略由调用方决定（例如搜索关键字需要先 trim）。
 */
export function compactParams(
  params: Readonly<Record<string, QueryValue>>,
): Record<string, string | number | boolean> {
  const compacted: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      compacted[key] = value
    }
  }
  return compacted
}
