import {
  escapeHtml,
  lineNumber,
  type MarkdownBlockRule,
  type MarkdownInlineRule,
  type MarkdownIt,
  type MarkdownRenderRule,
} from './markdownUtils'

const configuredParsers = new WeakSet<MarkdownIt>()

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
  const lineStart = lineNumber(state.bMarks, startLine, 0) + lineNumber(state.tShift, startLine, 0)
  const lineEnd = lineNumber(state.eMarks, startLine, lineStart)
  if (lineNumber(state.sCount, startLine, 0) - state.blkIndent >= 4) {
    return false
  }

  const opening = state.src.slice(lineStart, lineEnd).trim()
  let source: string
  let nextLine = startLine + 1

  if (opening === '$$') {
    let closingLine = nextLine
    while (closingLine < endLine) {
      const closingStart =
        lineNumber(state.bMarks, closingLine, 0) + lineNumber(state.tShift, closingLine, 0)
      const closingEnd = lineNumber(state.eMarks, closingLine, closingStart)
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

export function configureMathMarkdown(markdownIt: MarkdownIt): void {
  // 同一解析器重复配置时保持规则幂等，避免预览更新重复注册。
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
    return `<div data-type="math-unclosed-block" data-source="${escapeHtml(source)}">${escapeHtml(source)}</div>`
  }
}
