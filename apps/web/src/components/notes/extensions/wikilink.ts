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
export type BlockCheckStatus = 'ok' | 'missing' | 'duplicate' | 'unknown'

export interface WikilinkBlockTarget {
  kind: 'own' | 'shared'
  id: number
}

export type WikilinkBlockChecker = (
  target: WikilinkBlockTarget,
  blockId: string,
) => BlockCheckStatus

export interface WikilinkResolvers {
  resolveOwn: WikilinkTitleResolver
  resolveShared?: WikilinkSharedResolver
  resolveSelf?: WikilinkTitleResolver
  currentUsername?: string
  checkBlock?: WikilinkBlockChecker
}

export type WikilinkResolver = WikilinkTitleResolver | WikilinkResolvers

interface WikilinkMeta {
  username: string | null
  title: string
  anchor: string | null
  label: string
  blockId: string | null
  embed: boolean
}

const configuredParsers = new WeakSet<MarkdownIt>()

const wikilinkInlineRule: MarkdownInlineRule = (state, silent) => {
  const start = state.pos
  const embed = state.src.startsWith('![[', start)
  if (!embed && !state.src.startsWith('[[', start)) {
    return false
  }
  const open = embed ? start + 1 : start
  const close = state.src.indexOf(']]', open + 2)
  if (close === -1) {
    return false
  }
  const parsed = parseWikilink(state.src.slice(open + 2, close), embed)
  if (parsed === null) {
    return false
  }
  if (!silent) {
    const token = state.push(embed ? 'wikilink_embed' : 'wikilink', 'span', 0)
    token.meta = {
      username: parsed.username,
      title: parsed.title,
      anchor: parsed.anchor,
      label: parsed.label,
      blockId: parsed.blockId,
      embed: parsed.embed,
    }
  }
  state.pos = close + 2
  return true
}

function anchorAttribute(meta: WikilinkMeta): string {
  return meta.anchor === null ? '' : ` data-note-anchor="${escapeHtml(meta.anchor)}"`
}

function blockAttribute(meta: WikilinkMeta): string {
  return meta.blockId === null ? '' : ` data-note-block="${escapeHtml(meta.blockId)}"`
}

function queryString(meta: WikilinkMeta, prefix: string): string {
  const parts: string[] = []
  if (meta.anchor !== null) {
    parts.push(`anchor=${encodeURIComponent(meta.anchor)}`)
  }
  if (meta.blockId !== null) {
    parts.push(`block=${encodeURIComponent(meta.blockId)}`)
  }
  return parts.length === 0 ? '' : `${prefix}${parts.join('&')}`
}

function blockClass(meta: WikilinkMeta): string {
  return meta.blockId === null ? '' : ' note-wikilink-block'
}

function renderedLabel(meta: WikilinkMeta): string {
  const label = escapeHtml(meta.label)
  if (meta.blockId === null) {
    return label
  }
  return `${label}<span class="note-wikilink-block-marker" aria-hidden="true">^</span>`
}

function blockStatus(
  meta: WikilinkMeta,
  target: WikilinkBlockTarget,
  resolvers: WikilinkResolvers,
): BlockCheckStatus {
  if (meta.blockId === null) {
    return 'ok'
  }
  return resolvers.checkBlock?.(target, meta.blockId) ?? 'unknown'
}

function renderRemoteWikilink(
  usernameRaw: string,
  meta: WikilinkMeta,
  resolvers: WikilinkResolvers,
): string {
  const username = escapeHtml(usernameRaw)
  const title = escapeHtml(meta.title)
  const label = renderedLabel(meta)
  const anchorAttr = anchorAttribute(meta)
  const blockAttr = blockAttribute(meta)
  const ids = resolvers.resolveShared?.(usernameRaw, meta.title)
  if (ids === undefined || ids.length === 0) {
    return `<span class="note-wikilink note-wikilink-remote note-wikilink-broken${blockClass(meta)}" data-shared-username="${username}" data-note-title="${title}"${blockAttr}>${label}</span>`
  }
  if (ids.length > 1) {
    return `<a class="note-wikilink note-wikilink-remote note-wikilink-ambiguous${blockClass(meta)}" data-shared-username="${username}" data-note-title="${title}" data-note-ids="${ids.join(',')}"${anchorAttr}${blockAttr} tabindex="0">${label}</a>`
  }
  const [id] = ids
  const idText = String(id)
  const status = blockStatus(meta, { kind: 'shared', id: Number(idText) }, resolvers)
  if (status === 'missing') {
    return `<span class="note-wikilink note-wikilink-remote note-wikilink-broken note-wikilink-block" data-shared-username="${username}" data-note-title="${title}"${blockAttr}>${label}</span>`
  }
  if (status === 'duplicate') {
    return `<span class="note-wikilink note-wikilink-remote note-wikilink-block-ambiguous" data-shared-username="${username}" data-note-title="${title}"${blockAttr}>${label}</span>`
  }
  return `<a class="note-wikilink note-wikilink-remote${blockClass(meta)}" href="/notes/shared/${idText}${queryString(meta, '?')}" data-shared-note-id="${idText}"${anchorAttr}${blockAttr}>${label}</a>`
}

function renderOwnWikilink(
  meta: WikilinkMeta,
  ids: readonly number[] | undefined,
  resolvers: WikilinkResolvers,
): string {
  const title = escapeHtml(meta.title)
  const label = renderedLabel(meta)
  const anchorAttr = anchorAttribute(meta)
  const blockAttr = blockAttribute(meta)
  if (ids === undefined || ids.length === 0) {
    return `<span class="note-wikilink note-wikilink-broken${blockClass(meta)}" data-note-title="${title}"${blockAttr}>${label}</span>`
  }
  if (ids.length > 1) {
    return `<a class="note-wikilink note-wikilink-ambiguous${blockClass(meta)}" data-note-title="${title}" data-note-ids="${ids.join(',')}"${anchorAttr}${blockAttr} tabindex="0">${label}</a>`
  }
  const [id] = ids
  const idText = String(id)
  const status = blockStatus(meta, { kind: 'own', id: Number(idText) }, resolvers)
  if (status === 'missing') {
    return `<span class="note-wikilink note-wikilink-broken note-wikilink-block" data-note-title="${title}"${blockAttr}>${label}</span>`
  }
  if (status === 'duplicate') {
    return `<span class="note-wikilink note-wikilink-block-ambiguous" data-note-title="${title}"${blockAttr}>${label}</span>`
  }
  return `<a class="note-wikilink${blockClass(meta)}" href="/notes?note=${idText}${queryString(meta, '&')}" data-note-id="${idText}"${anchorAttr}${blockAttr}>${label}</a>`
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
  return renderOwnWikilink(meta, ids, resolvers)
}

function renderEmbed(
  tokens: Parameters<MarkdownRenderRule>[0],
  index: number,
  resolvers: WikilinkResolvers,
): string {
  const token = tokens[index]
  const meta = (token as { meta: WikilinkMeta }).meta
  const title = escapeHtml(meta.title)
  const label = escapeHtml(meta.label)
  const anchorAttr = meta.anchor === null ? '' : ` data-embed-anchor="${escapeHtml(meta.anchor)}"`
  const blockAttr = meta.blockId === null ? '' : ` data-embed-block="${escapeHtml(meta.blockId)}"`
  const baseAttrs = `class="note-embed" data-note-embed="true" data-embed-state="loading" data-embed-title="${title}" data-embed-label="${label}"${anchorAttr}${blockAttr}`
  const username = meta.username
  if (username !== null && username !== resolvers.currentUsername) {
    const ids = resolvers.resolveShared?.(username, meta.title)
    if (ids === undefined || ids.length === 0) {
      return `<figure ${baseAttrs} data-embed-kind="unresolved" data-embed-reason="missing" data-embed-username="${escapeHtml(username)}"></figure>`
    }
    if (ids.length > 1) {
      return `<figure ${baseAttrs} data-embed-kind="unresolved" data-embed-reason="ambiguous" data-embed-username="${escapeHtml(username)}"></figure>`
    }
    const [id] = ids
    return `<figure ${baseAttrs} data-embed-kind="shared" data-shared-note-id="${String(id)}" data-embed-username="${escapeHtml(username)}"></figure>`
  }
  const ids =
    username === null
      ? resolvers.resolveOwn(meta.title)
      : (resolvers.resolveSelf ?? resolvers.resolveOwn)(meta.title)
  if (ids === undefined || ids.length === 0) {
    return `<figure ${baseAttrs} data-embed-kind="unresolved" data-embed-reason="missing"></figure>`
  }
  if (ids.length > 1) {
    return `<figure ${baseAttrs} data-embed-kind="unresolved" data-embed-reason="ambiguous"></figure>`
  }
  const [id] = ids
  return `<figure ${baseAttrs} data-embed-kind="own" data-note-id="${String(id)}"></figure>`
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
  markdownIt.renderer.rules['wikilink_embed'] = (tokens, index) =>
    renderEmbed(tokens, index, resolvers)
}
