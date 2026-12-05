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
