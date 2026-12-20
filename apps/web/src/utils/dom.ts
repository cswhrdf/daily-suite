/** 读取已挂载模板中必然存在的元素，缺失时抛错以暴露模板装配问题。 */
export function requireElement<T extends Element>(element: T | null, selector: string): T {
  if (element === null) {
    throw new Error(`缺少模板元素：${selector}`)
  }
  return element
}
