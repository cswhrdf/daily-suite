/** 把服务端返回的时间字符串格式化为本地可读文本。 */
export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString()
}
