import { parseWikilink } from '@/utils/noteGraph'

import {
  escapeHtml,
  type MarkdownInlineRule,
  type MarkdownIt,
  type MarkdownRenderRule,
} from './markdownUtils'

export type WikilinkTitleResolver = (title: string) => readonly number[] | undefined
export type WikilinkSharedResolver = (
  username: string,
  title: string,
) => readonly number[] | undefined

export interface WikilinkResolvers {
  resolveOwn: WikilinkTitleResolver
  resolveShared?: WikilinkSharedResolver
  resolveSelf?: WikilinkTitleResolver
  currentUsername?: string
}

export type WikilinkResolver = WikilinkTitleResolver | WikilinkResolvers

interface WikilinkMeta {
  username: string | null
  title: string
  anchor: string | null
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
    token.meta = {
      username: parsed.username,
      title: parsed.title,
      anchor: parsed.anchor,
      label: parsed.label,
    }
  }
  state.pos = close + 2
  return true
}

function anchorAttribute(meta: WikilinkMeta): string {
  return meta.anchor === null ? '' : ` data-note-anchor="${escapeHtml(meta.anchor)}"`
}

function anchorQuery(meta: WikilinkMeta, prefix: string): string {
  return meta.anchor === null ? '' : `${prefix}anchor=${encodeURIComponent(meta.anchor)}`
}

function renderRemoteWikilink(
  usernameRaw: string,
  meta: WikilinkMeta,
  resolvers: WikilinkResolvers,
): string {
  const username = escapeHtml(usernameRaw)
  const title = escapeHtml(meta.title)
  const label = escapeHtml(meta.label)
  const anchorAttr = anchorAttribute(meta)
  const ids = resolvers.resolveShared?.(usernameRaw, meta.title)
  if (ids === undefined || ids.length === 0) {
    return `<span class="note-wikilink note-wikilink-remote note-wikilink-broken" data-shared-username="${username}" data-note-title="${title}">${label}</span>`
  }
  if (ids.length > 1) {
    return `<a class="note-wikilink note-wikilink-remote note-wikilink-ambiguous" data-shared-username="${username}" data-note-title="${title}" data-note-ids="${ids.join(',')}"${anchorAttr} tabindex="0">${label}</a>`
  }
  const [id] = ids
  const idText = String(id)
  return `<a class="note-wikilink note-wikilink-remote" href="/notes/shared/${idText}${anchorQuery(meta, '?')}" data-shared-note-id="${idText}"${anchorAttr}>${label}</a>`
}

function renderWikilink(
  tokens: Parameters<MarkdownRenderRule>[0],
  index: number,
  resolvers: WikilinkResolvers,
): string {
  const token = tokens[index]
  const meta = (token as { meta: WikilinkMeta }).meta
  const username = meta.username
  if (username !== null && username !== resolvers.currentUsername) {
    return renderRemoteWikilink(username, meta, resolvers)
  }
  const ids =
    username === null
      ? resolvers.resolveOwn(meta.title)
      : (resolvers.resolveSelf ?? resolvers.resolveOwn)(meta.title)
  const title = escapeHtml(meta.title)
  const label = escapeHtml(meta.label)
  const anchorAttr = anchorAttribute(meta)
  if (ids === undefined || ids.length === 0) {
    return `<span class="note-wikilink note-wikilink-broken" data-note-title="${title}">${label}</span>`
  }
  if (ids.length > 1) {
    return `<a class="note-wikilink note-wikilink-ambiguous" data-note-title="${title}" data-note-ids="${ids.join(',')}"${anchorAttr} tabindex="0">${label}</a>`
  }
  const [id] = ids
  const idText = String(id)
  return `<a class="note-wikilink" href="/notes?note=${idText}${anchorQuery(meta, '&')}" data-note-id="${idText}"${anchorAttr}>${label}</a>`
}

export function configureWikilinkMarkdown(
  markdownIt: MarkdownIt,
  resolver: WikilinkResolver,
): void {
  // 同一解析器重复配置时保持规则幂等，避免预览更新重复注册。
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)
  const resolvers: WikilinkResolvers =
    typeof resolver === 'function' ? { resolveOwn: resolver } : resolver
  markdownIt.inline.ruler.before('linkify', 'wikilink', wikilinkInlineRule)
  markdownIt.renderer.rules['wikilink'] = (tokens, index) =>
    renderWikilink(tokens, index, resolvers)
}
