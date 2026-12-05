import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { MarkdownNodeSpec } from 'tiptap-markdown'

export type MarkdownIt = Parameters<NonNullable<NonNullable<MarkdownNodeSpec['parse']>['setup']>>[0]
export type MarkdownBlockRule = Parameters<MarkdownIt['block']['ruler']['before']>[2]
export type MarkdownInlineRule = Parameters<MarkdownIt['inline']['ruler']['before']>[2]
export type MarkdownRenderRule = NonNullable<MarkdownIt['renderer']['rules'][string]>

export function readStringAttribute(node: ProseMirrorNode, name: string): string {
  const value = (node.attrs as Record<string, unknown>)[name]
  return typeof value === 'string' ? value : ''
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
