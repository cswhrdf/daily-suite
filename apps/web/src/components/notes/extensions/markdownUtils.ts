import type MarkdownItType from 'markdown-it'

export type MarkdownIt = MarkdownItType
export type MarkdownBlockRule = Parameters<MarkdownIt['block']['ruler']['before']>[2]
export type MarkdownInlineRule = Parameters<MarkdownIt['inline']['ruler']['before']>[2]
export type MarkdownRenderRule = NonNullable<MarkdownIt['renderer']['rules'][string]>

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * 读取 markdown-it 行定位数组中的数值。
 *
 * 解析阶段这些数组恒为稠密数组；这里对越界读取做显式兼容，避免直接下标访问。
 */
export function lineNumber(values: readonly number[], index: number, fallback: number): number {
  return values[index] ?? fallback
}
