import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { NodeView } from '@tiptap/pm/view'
import { Extension, Node, mergeAttributes, type NodeViewRenderer } from '@tiptap/vue-3'
import katex from 'katex'
import type { MarkdownNodeSpec } from 'tiptap-markdown'

import {
  escapeHtml,
  type MarkdownBlockRule,
  type MarkdownInlineRule,
  type MarkdownIt,
  type MarkdownRenderRule,
  readStringAttribute,
} from './markdownUtils'

const configuredParsers = new WeakSet<MarkdownIt>()

function renderKatex(source: string, displayMode: boolean): string {
  return katex.renderToString(source, { displayMode, throwOnError: false })
}

function createMathNodeView(
  node: ProseMirrorNode,
  displayMode: boolean,
  expectedType: string,
): NodeView {
  const dom = document.createElement(displayMode ? 'div' : 'span')
  dom.className = displayMode ? 'note-math-block' : 'note-math-inline'
  dom.dataset['type'] = displayMode ? 'math-block' : 'math-inline'

  const render = (currentNode: ProseMirrorNode): void => {
    const source = readStringAttribute(currentNode, 'source')
    dom.dataset['source'] = source
    dom.innerHTML = renderKatex(source, displayMode)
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

const mathInlineRule: MarkdownInlineRule = (state, silent) => {
  const start = state.pos
  if (state.src[start] !== '$' || state.src[start + 1] === '$') {
    return false
  }

  let closing = start + 1
  while (closing < state.posMax) {
    const character = state.src[closing]
    if (character === '\n') {
      return false
    }
    if (character === '\\') {
      closing += 2
      continue
    }
    if (character === '$') {
      break
    }
    closing += 1
  }
  if (closing >= state.posMax || closing === start + 1) {
    return false
  }

  if (!silent) {
    const token = state.push('math_inline', '', 0)
    token.content = state.src.slice(start + 1, closing)
  }
  state.pos = closing + 1
  return true
}

const mathBlockRule: MarkdownBlockRule = (state, startLine, endLine, silent) => {
  const lineStart = (state.bMarks[startLine] ?? 0) + (state.tShift[startLine] ?? 0)
  const lineEnd = state.eMarks[startLine] ?? lineStart
  if ((state.sCount[startLine] ?? 0) - state.blkIndent >= 4) {
    return false
  }

  const opening = state.src.slice(lineStart, lineEnd).trim()
  let source: string
  let nextLine = startLine + 1

  if (opening === '$$') {
    let closingLine = nextLine
    while (closingLine < endLine) {
      const closingStart = (state.bMarks[closingLine] ?? 0) + (state.tShift[closingLine] ?? 0)
      const closingEnd = state.eMarks[closingLine] ?? closingStart
      if (state.src.slice(closingStart, closingEnd).trim() === '$$') {
        break
      }
      closingLine += 1
    }
    if (closingLine === endLine) {
      if (!silent) {
        const token = state.push('math_unclosed_block', '', 0)
        token.content = state.getLines(startLine, endLine, state.blkIndent, false)
        state.line = endLine
      }
      return true
    }
    source = state.getLines(startLine + 1, closingLine, state.blkIndent, false)
    nextLine = closingLine + 1
  } else {
    if (opening.length <= 4 || !opening.startsWith('$$') || !opening.endsWith('$$')) {
      return false
    }
    source = opening.slice(2, -2)
  }

  if (!silent) {
    const token = state.push('math_block', '', 0)
    token.content = source
    state.line = nextLine
  }
  return true
}

function renderMathToken(
  tokens: Parameters<MarkdownRenderRule>[0],
  index: number,
  displayMode: boolean,
): string {
  const source = tokens[index]?.content ?? ''
  const tag = displayMode ? 'div' : 'span'
  const type = displayMode ? 'math-block' : 'math-inline'
  return `<${tag} data-type="${type}" data-source="${escapeHtml(source)}"></${tag}>`
}

function configureMathMarkdown(markdownIt: MarkdownIt): void {
  // tiptap-markdown 每次解析都会调用 setup，用 WeakSet 防止重复注册规则。
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)
  markdownIt.inline.ruler.before('escape', 'math_inline', mathInlineRule)
  markdownIt.block.ruler.before('fence', 'math_block', mathBlockRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  })
  markdownIt.renderer.rules['math_inline'] = (tokens, index) =>
    renderMathToken(tokens, index, false)
  markdownIt.renderer.rules['math_block'] = (tokens, index) => renderMathToken(tokens, index, true)
  markdownIt.renderer.rules['math_unclosed_block'] = (tokens, index) => {
    const source = tokens[index]?.content ?? ''
    return `<div data-type="math-unclosed-block" data-source="${escapeHtml(source)}"></div>`
  }
}

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      source: {
        default: '',
        rendered: false,
        parseHTML: (element) => element.getAttribute('data-source') ?? '',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-type="math-inline"]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-source': readStringAttribute(node, 'source'),
        'data-type': 'math-inline',
      }),
    ]
  },

  addNodeView(): NodeViewRenderer {
    return ({ node }) => createMathNodeView(node, false, this.name)
  },

  addStorage(): { markdown: MarkdownNodeSpec } {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`$${readStringAttribute(node, 'source')}$`)
        },
        parse: { setup: configureMathMarkdown },
      },
    }
  },
})

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      source: {
        default: '',
        rendered: false,
        parseHTML: (element) => element.getAttribute('data-source') ?? '',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-source': readStringAttribute(node, 'source'),
        'data-type': 'math-block',
      }),
    ]
  },

  addNodeView(): NodeViewRenderer {
    return ({ node }) => createMathNodeView(node, true, this.name)
  },

  addStorage(): { markdown: MarkdownNodeSpec } {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`$$\n${readStringAttribute(node, 'source')}\n$$`)
          state.closeBlock(node)
        },
        parse: { setup: configureMathMarkdown },
      },
    }
  },
})

const MathUnclosedBlock = Node.create({
  name: 'mathUnclosedBlock',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      source: {
        default: '',
        rendered: false,
        parseHTML: (element) => element.getAttribute('data-source') ?? '',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-unclosed-block"]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const source = readStringAttribute(node, 'source')
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-source': source,
        'data-type': 'math-unclosed-block',
      }),
      source,
    ]
  },

  addStorage(): { markdown: MarkdownNodeSpec } {
    return {
      markdown: {
        serialize(state, node) {
          state.write(readStringAttribute(node, 'source'))
          state.closeBlock(node)
        },
        parse: { setup: configureMathMarkdown },
      },
    }
  },
})

export const MathExtension = Extension.create({
  name: 'math',

  addExtensions() {
    return [MathInline, MathBlock, MathUnclosedBlock]
  },
})
