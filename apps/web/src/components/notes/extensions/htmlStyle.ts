import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { NodeView } from '@tiptap/pm/view'
import { Extension, Node, mergeAttributes, type NodeViewRenderer } from '@tiptap/vue-3'
import DOMPurify from 'dompurify'
import type { MarkdownNodeSpec } from 'tiptap-markdown'

import './htmlStyle.css'

import {
  escapeHtml,
  type MarkdownBlockRule,
  type MarkdownInlineRule,
  type MarkdownIt,
  readStringAttribute,
} from './markdownUtils'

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

function createHtmlNodeView(
  node: ProseMirrorNode,
  expectedType: 'htmlBlock' | 'htmlInline',
): NodeView {
  const inline = expectedType === 'htmlInline'
  const dom = document.createElement(inline ? 'span' : 'div')
  dom.dataset['noteHtml'] = inline ? 'inline' : 'block'
  dom.setAttribute(inline ? 'data-note-html-inline' : 'data-note-html-block', '')

  const render = (currentNode: ProseMirrorNode): void => {
    dom.innerHTML = sanitizeNoteHtml(readStringAttribute(currentNode, 'html'))
  }
  render(node)

  return {
    dom,
    update(updatedNode) {
      if (updatedNode.type.name !== expectedType) {
        return false
      }
      render(updatedNode)
      return true
    },
    destroy() {
      dom.replaceChildren()
    },
  }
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
  const lineStart = (state.bMarks[startLine] ?? 0) + (state.tShift[startLine] ?? 0)
  if (
    !state.md.options.html ||
    (state.sCount[startLine] ?? 0) - state.blkIndent >= 4 ||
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

function configureHtmlMarkdown(markdownIt: MarkdownIt): void {
  // tiptap-markdown 每次解析都会调用 setup，用 WeakSet 防止重复注册规则。
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)

  markdownIt.inline.ruler.before('html_inline', 'note_html_inline', htmlSpanRule)
  markdownIt.block.ruler.before('html_block', 'note_html_block', htmlBlockRule, {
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
  markdownIt.renderer.rules.html_inline = (tokens, index) =>
    escapeHtml(tokens[index]?.content ?? '')
  markdownIt.renderer.rules.html_block = (tokens, index) => {
    const html = sanitizeNoteHtml(tokens[index]?.content ?? '').trim()
    return html === '' ? '' : `<div data-note-html-block data-source="${escapeHtml(html)}"></div>`
  }
}

function htmlAttributes(node: ProseMirrorNode): Record<string, string> {
  return { 'data-source': readStringAttribute(node, 'html') }
}

export const HtmlBlock = Node.create({
  name: 'htmlBlock',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      html: {
        default: '',
        rendered: false,
        parseHTML: (element) => element.getAttribute('data-source') ?? '',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-note-html-block]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, htmlAttributes(node), { 'data-note-html-block': '' }),
    ]
  },

  addNodeView(): NodeViewRenderer {
    return ({ node }) => createHtmlNodeView(node, 'htmlBlock')
  },

  addStorage(): { markdown: MarkdownNodeSpec } {
    return {
      markdown: {
        serialize(state, node) {
          state.write(readStringAttribute(node, 'html'))
          state.closeBlock(node)
        },
        parse: { setup: configureHtmlMarkdown },
      },
    }
  },
})

export const HtmlInline = Node.create({
  name: 'htmlInline',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      html: {
        default: '',
        rendered: false,
        parseHTML: (element) => element.getAttribute('data-source') ?? '',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-note-html-inline]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, htmlAttributes(node), { 'data-note-html-inline': '' }),
    ]
  },

  addNodeView(): NodeViewRenderer {
    return ({ node }) => createHtmlNodeView(node, 'htmlInline')
  },

  addStorage(): { markdown: MarkdownNodeSpec } {
    return {
      markdown: {
        serialize(state, node) {
          state.write(readStringAttribute(node, 'html'))
        },
        parse: { setup: configureHtmlMarkdown },
      },
    }
  },
})

export const HtmlStyleExtension = Extension.create({
  name: 'htmlStyle',

  addExtensions() {
    return [HtmlBlock, HtmlInline]
  },
})
