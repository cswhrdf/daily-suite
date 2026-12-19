export interface NoteLinkInput {
  username?: string | null
  title: string
  alias?: string
  anchor?: string
}

/** 标题进入 `[[...]]` 目标段前必须合法，否则渲染层会直接判为无效语法。 */
export function isValidNoteLinkTitle(title: string): boolean {
  const trimmed = title.trim()
  return (
    trimmed !== '' &&
    !trimmed.includes('[') &&
    !trimmed.includes(']') &&
    !trimmed.includes('\n') &&
    !trimmed.includes('\r')
  )
}

/** 清洗别名/锚点片段：移除会截断语法或破坏嵌套的字符，并折叠换行。 */
export function sanitizeLinkSegment(value: string): string {
  return value
    .replace(/[[\]|]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
}

/** 清洗锚点：在通用清洗基础上去掉 Markdown 书写习惯的前导 `#`。 */
export function sanitizeAnchor(value: string): string {
  return sanitizeLinkSegment(value).replace(/^#+/, '').trim()
}

/**
 * 拼装 L1 笔记链接原文：`[[标题#锚点|别名]]` / `[[@用户名/标题#锚点|别名]]`。
 *
 * 不生成 L2 嵌入、L3 块引用与 L4 路径前缀；别名与标题相同或为空时省略别名段。
 */
export function formatNoteLink(input: NoteLinkInput): string {
  const title = input.title.trim()
  const username = input.username?.trim() ?? ''
  const anchor = sanitizeAnchor(input.anchor ?? '')
  const alias = sanitizeLinkSegment(input.alias ?? '')
  const target = username === '' ? title : `@${username}/${title}`
  const anchorSegment = anchor === '' ? '' : `#${anchor}`
  const aliasSegment = alias === '' || alias === title ? '' : `|${alias}`
  return `[[${target}${anchorSegment}${aliasSegment}]]`
}
