import { extractMarkdownHeadingLines } from '@/utils/noteResolution'

export interface TocHeading {
  /** 由源码行号派生的唯一键，同一行只会存在一个标题。 */
  key: string
  level: number
  text: string
  /** 1 起的源码行号，供分屏模式定位编辑区。 */
  line: number
  /** 预览锚点：同名标题从第 2 个起追加 #N，与互链锚点语法一致。 */
  anchor: string
}

/** 从 Markdown 正文构建目录项：同名标题按出现顺序补充 #N 锚点避免歧义。 */
export function buildTocHeadings(content: string): TocHeading[] {
  const occurrences = new Map<string, number>()
  return extractMarkdownHeadingLines(content).map((heading) => {
    const ordinal = (occurrences.get(heading.text) ?? 0) + 1
    occurrences.set(heading.text, ordinal)
    return {
      key: `heading-${String(heading.line)}`,
      level: heading.level,
      text: heading.text,
      line: heading.line,
      anchor: ordinal > 1 ? `${heading.text}#${String(ordinal)}` : heading.text,
    }
  })
}
