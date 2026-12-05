import { escapeHtml, type MarkdownIt } from './markdownUtils'

const configuredParsers = new WeakSet<MarkdownIt>()

export function configureMermaidMarkdown(markdownIt: MarkdownIt): void {
  // 同一解析器重复配置时保持规则幂等，避免预览更新重复注册。
  if (configuredParsers.has(markdownIt)) {
    return
  }
  configuredParsers.add(markdownIt)

  const defaultFence = markdownIt.renderer.rules.fence
  markdownIt.renderer.rules.fence = (tokens, index, options, env, renderer) => {
    const token = tokens[index]
    if (token?.info.trim().toLowerCase() !== 'mermaid') {
      return defaultFence?.(tokens, index, options, env, renderer) ?? ''
    }
    return `<pre data-type="mermaid"><code>${escapeHtml(token.content)}</code></pre>`
  }
}
