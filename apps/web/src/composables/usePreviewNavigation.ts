import { onBeforeUnmount } from 'vue'

import {
  BLOCK_HIGHLIGHT_CLASS,
  BLOCK_HIGHLIGHT_DURATION_MS,
  BLOCK_HIGHLIGHT_REDUCED_DURATION_MS,
  findBlockMarker,
  resolveBlockContainer,
} from '@/utils/noteBlocks'
import { parseSectionAnchor } from '@/utils/noteResolution'

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 把预览宿主元素解析为实际渲染内容的根：Shadow DOM 下取影子树内的内容容器。 */
function resolvePreviewRoot(preview: HTMLElement): HTMLElement {
  const shadow = preview.shadowRoot
  if (shadow === null) {
    return preview
  }
  return shadow.querySelector<HTMLElement>('[data-note-preview-content]') ?? preview
}

export interface PreviewNavigation {
  clearHighlight: () => void
  scrollToAnchor: (preview: HTMLElement, anchor: string) => boolean
  scrollToBlock: (preview: HTMLElement, blockId: string, announceText?: string) => boolean
}

/** 预览定位与块高亮：滚动到标题锚点或块标记，并短暂高亮目标块。 */
export function usePreviewNavigation(): PreviewNavigation {
  let highlightTimer: ReturnType<typeof setTimeout> | null = null
  let highlighted: HTMLElement | null = null

  function clearHighlight(): void {
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer)
      highlightTimer = null
    }
    if (highlighted !== null) {
      highlighted.classList.remove(BLOCK_HIGHLIGHT_CLASS)
      highlighted = null
    }
  }

  function scrollToAnchor(preview: HTMLElement, anchor: string): boolean {
    const parsed = parseSectionAnchor(anchor)
    if (parsed === null) {
      return false
    }
    const root = resolvePreviewRoot(preview)
    const headings = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(
      (element) => element.closest('[data-note-embed]') === null,
    )
    const exact = headings.find((element) => element.textContent.trim() === anchor.trim())
    if (exact !== undefined) {
      exact.scrollIntoView({ block: 'start' })
      return true
    }
    if (parsed.ordinal === null) {
      return false
    }
    const matches = headings.filter((element) => element.textContent.trim() === parsed.text)
    const target = matches[parsed.ordinal - 1]
    if (target === undefined) {
      return false
    }
    target.scrollIntoView({ block: 'start' })
    return true
  }

  function scrollToBlock(preview: HTMLElement, blockId: string, announceText?: string): boolean {
    const root = resolvePreviewRoot(preview)
    const marker = findBlockMarker(root, blockId)
    if (marker === null) {
      return false
    }
    const container = resolveBlockContainer(marker)
    clearHighlight()
    const reduced = prefersReducedMotion()
    container.classList.add(BLOCK_HIGHLIGHT_CLASS)
    container.setAttribute('tabindex', '-1')
    container.focus({ preventScroll: true })
    container.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
    if (announceText !== undefined) {
      const region = root.querySelector<HTMLElement>('[data-test="note-block-announce"]')
      if (region !== null) {
        region.textContent = announceText
      }
    }
    highlighted = container
    highlightTimer = setTimeout(
      () => {
        container.classList.remove(BLOCK_HIGHLIGHT_CLASS)
        highlightTimer = null
        highlighted = null
      },
      reduced ? BLOCK_HIGHLIGHT_REDUCED_DURATION_MS : BLOCK_HIGHLIGHT_DURATION_MS,
    )
    return true
  }

  onBeforeUnmount(clearHighlight)

  return { clearHighlight, scrollToAnchor, scrollToBlock }
}
