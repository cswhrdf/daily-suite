import DOMPurify from 'dompurify'

import {
  escapeHtml,
  lineNumber,
  type MarkdownBlockRule,
  type MarkdownInlineRule,
  type MarkdownIt,
} from './markdownUtils'
import { sanitizeNoteCss } from './noteCss'

export const NOTE_ALLOWED_CLASSES = [
  'note-info',
  'note-success',
  'note-warning',
  'note-error',
  'note-muted',
  'note-highlight',
] as const

const allowedClasses: ReadonlySet<string> = new Set(NOTE_ALLOWED_CLASSES)
const configuredParsers = new WeakSet<MarkdownIt>()

export function sanitizeNoteHtml(html: string): string {
  const sanitized = DOMPurify.sanitize(html, {
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    ALLOWED_ATTR: ['class'],
    ALLOWED_TAGS: ['div', 'span', 'section'],
    FORBID_ATTR: ['style'],
    FORBID_CONTENTS: ['script', 'iframe', 'object', 'style'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'style'],
  })
  const doc = new DOMParser().parseFromString(sanitized, 'text/html')
  doc.body.querySelectorAll('*').forEach((element) => {
    const retained = [...element.classList].filter((className) => allowedClasses.has(className))
    if (retained.length === 0) {
      element.removeAttribute('class')
    } else {
      element.setAttribute('class', retained.join(' '))
    }
  })
  return doc.body.innerHTML
}

const htmlSpanRule: MarkdownInlineRule = (state, silent) => {
  if (!state.md.options.html || state.src[state.pos] !== '<') {
    return false
  }
  const match = /^<span(?:\s[^>]*)?>[\s\S]*?<\/span\s*>/i.exec(state.src.slice(state.pos))
  if (match === null) {
    return false
  }
  if (!silent) {
    const token = state.push('note_html_inline', '', 0)
    token.content = sanitizeNoteHtml(match[0])
  }
  state.pos += match[0].length
  return true
}

const htmlBlockRule: MarkdownBlockRule = (state, startLine, endLine, silent) => {
  const lineStart = lineNumber(state.bMarks, startLine, 0) + lineNumber(state.tShift, startLine, 0)
  if (
    !state.md.options.html ||
    lineNumber(state.sCount, startLine, 0) - state.blkIndent >= 4 ||
    state.src[lineStart] !== '<'
  ) {
    return false
  }

  const match = /^<(div|section)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/i.exec(state.src.slice(lineStart))
  if (match === null) {
    return false
  }
  if (!silent) {
    const lineCount = match[0].split('\n').length
    const nextLine = Math.min(startLine + lineCount, endLine)
    const token = state.push('note_html_block', '', 0)
    token.map = [startLine, nextLine]
    token.content = sanitizeNoteHtml(match[0])
    state.line = nextLine
  }
  return true
}

const cssBlockRule: MarkdownBlockRule = (state, startLine, endLine, silent) => {
  const lineStart = lineNumber(state.bMarks, startLine, 0) + lineNumber(state.tShift, startLine, 0)
  if (
    !state.md.options.html ||
    lineNumber(state.sCount, startLine, 0) - state.blkIndent >= 4 ||
    state.src[lineStart] !== '<'
  ) {
    return false
  }

  const match = /^<style(?:\s[^>]*)?>([\s\S]*?)<\/style\s*>/i.exec(state.src.slice(lineStart))
  if (match === null) {
    return false
  }
  if (!silent) {
    const lineCount = match[0].split('\n').length
    const nextLine = Math.min(startLine + lineCount, endLine)
    const token = state.push('note_css_block', '', 0)
    token.map = [startLine, nextLine]
    token.content = match[0].replace(/^<style(?:\s[^>]*)?>/i, '').replace(/<\/style\s*>$/i, '')
    state.line = nextLine
  }
  return true
}

export function configureHtmlMarkdown(markdownIt: MarkdownIt): void {
  // 同一解析器重复配置时保持规则幂等，避免预览更新重复注册。
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)

  markdownIt.inline.ruler.before('html_inline', 'note_html_inline', htmlSpanRule)
  markdownIt.block.ruler.before('html_block', 'note_html_block', htmlBlockRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  })
  markdownIt.block.ruler.before('html_block', 'note_css_block', cssBlockRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  })
  markdownIt.renderer.rules['note_html_inline'] = (tokens, index) => {
    const html = tokens[index]?.content ?? ''
    return html === ''
      ? ''
      : `<span data-note-html-inline data-source="${escapeHtml(html)}"></span>`
  }
  markdownIt.renderer.rules['note_html_block'] = (tokens, index) => {
    const html = tokens[index]?.content ?? ''
    return html === '' ? '' : `<div data-note-html-block data-source="${escapeHtml(html)}"></div>`
  }
  markdownIt.renderer.rules['note_css_block'] = (tokens, index) => {
    const css = sanitizeNoteCss(tokens[index]?.content ?? '')
    return css === '' ? '' : `<div data-note-css data-source="${escapeHtml(css)}"></div>`
  }
  markdownIt.renderer.rules.html_inline = (tokens, index) =>
    escapeHtml(tokens[index]?.content ?? '')
  markdownIt.renderer.rules.html_block = (tokens, index) => {
    const html = sanitizeNoteHtml(tokens[index]?.content ?? '').trim()
    return html === '' ? '' : `<div data-note-html-block data-source="${escapeHtml(html)}"></div>`
  }
}
