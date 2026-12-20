import { BLOCK_MARKER_CLASS, stripTrailingBlockMarker } from '@/utils/noteBlocks'

import { escapeHtml, type MarkdownIt } from './markdownUtils'

const configuredParsers = new WeakSet<MarkdownIt>()

interface BlockMarkerMeta {
  blockId?: string
}

function readBlockId(meta: unknown): string | undefined {
  const blockMeta = meta as BlockMarkerMeta | null | undefined
  return blockMeta?.blockId
}

function assignBlockId(token: { meta: unknown }, blockId: string): void {
  token.meta = { ...(token.meta ?? {}), blockId }
}

/**
 * 注册 L3 块标记的 Markdown 核心规则。
 *
 * 在 inline 解析之前剥离段落/列表/代码块末尾的 `^id`，解析完成后把不可见的
 * 标记节点写回 DOM，供预览滚动定位与高亮使用。
 */
export function configureBlockMarkersMarkdown(markdownIt: MarkdownIt): void {
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)
  markdownIt.core.ruler.before('inline', 'note_block_markers_strip', (state) => {
    for (const token of state.tokens) {
      if (token.type === 'inline') {
        const stripped = stripTrailingBlockMarker(token.content, { allowEmptyPrefix: false })
        if (stripped !== null) {
          token.content = stripped.text
          assignBlockId(token, stripped.id)
        }
        continue
      }
      if (token.type === 'fence' || token.type === 'code_block') {
        const stripped = stripTrailingBlockMarker(token.content, { allowEmptyPrefix: true })
        if (stripped !== null) {
          token.content = stripped.text
          assignBlockId(token, stripped.id)
        }
      }
    }
  })
  markdownIt.core.ruler.after('inline', 'note_block_markers_emit', (state) => {
    const nextTokens: typeof state.tokens = []
    for (const token of state.tokens) {
      nextTokens.push(token)
      const blockId = readBlockId(token.meta)
      if (blockId === undefined) {
        continue
      }
      const marker = new state.Token('block_marker', '', 0)
      marker.meta = { blockId }
      if (token.type === 'inline') {
        token.children = [...(token.children ?? []), marker]
      } else {
        nextTokens.push(marker)
      }
    }
    state.tokens = nextTokens
  })
  markdownIt.renderer.rules['block_marker'] = (tokens, index) => {
    const blockId = readBlockId(tokens[index]?.meta) ?? ''
    return `<span class="${BLOCK_MARKER_CLASS}" data-note-block-id="${escapeHtml(blockId)}" aria-hidden="true"></span>`
  }
}
