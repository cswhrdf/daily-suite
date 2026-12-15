import { parseWikilink } from '@/utils/noteGraph'

import {
  escapeHtml,
  type MarkdownInlineRule,
  type MarkdownIt,
  type MarkdownRenderRule,
} from './markdownUtils'

export type WikilinkTitleResolver = (title: string) => readonly number[] | undefined

interface WikilinkMeta {
  title: string
  label: string
}

const configuredParsers = new WeakSet<MarkdownIt>()

const wikilinkInlineRule: MarkdownInlineRule = (state, silent) => {
  const start = state.pos
  if (!state.src.startsWith('[[', start)) {
    return false
  }
  const close = state.src.indexOf(']]', start + 2)
  if (close === -1) {
    return false
  }
  const parsed = parseWikilink(state.src.slice(start + 2, close))
  if (parsed === null) {
    return false
  }
  if (!silent) {
    const token = state.push('wikilink', 'span', 0)
    token.meta = { title: parsed.title, label: parsed.label }
  }
  state.pos = close + 2
  return true
}

function renderWikilink(
  tokens: Parameters<MarkdownRenderRule>[0],
  index: number,
  resolver: WikilinkTitleResolver,
): string {
  const token = tokens[index]
  const meta = (token as { meta: WikilinkMeta }).meta
  const ids = resolver(meta.title)
  const title = escapeHtml(meta.title)
  const label = escapeHtml(meta.label)
  if (ids === undefined || ids.length === 0) {
    return `<span class="note-wikilink note-wikilink-broken" data-note-title="${title}">${label}</span>`
  }
  if (ids.length > 1) {
    return `<a class="note-wikilink note-wikilink-ambiguous" data-note-title="${title}" data-note-ids="${ids.join(',')}" tabindex="0">${label}</a>`
  }
  const [id] = ids
  const idText = String(id)
  return `<a class="note-wikilink" href="/notes?note=${idText}" data-note-id="${idText}">${label}</a>`
}

export function configureWikilinkMarkdown(
  markdownIt: MarkdownIt,
  resolver: WikilinkTitleResolver,
): void {
  // 同一解析器重复配置时保持规则幂等，避免预览更新重复注册。
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)
  markdownIt.inline.ruler.before('linkify', 'wikilink', wikilinkInlineRule)
  markdownIt.renderer.rules['wikilink'] = (tokens, index) => renderWikilink(tokens, index, resolver)
}
