import MarkdownIt from 'markdown-it'

export function createMarkdownParser(
  configure: (parser: MarkdownIt) => void,
  html = true,
): MarkdownIt {
  const parser = new MarkdownIt({ html, linkify: true })
  configure(parser)
  // 再配置一次以覆盖解析规则的幂等分支。
  configure(parser)
  return parser
}
