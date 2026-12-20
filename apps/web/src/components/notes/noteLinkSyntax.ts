export interface NoteLinkInput {
  username?: string | null
  title: string
  alias?: string
  anchor?: string
  embed?: boolean
  folderPath?: string
  blockId?: string
}

const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const FORBIDDEN_PATH_CHARS = /[[\]|#^@]/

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

/** 规范化文件夹路径：按 `/` 分段去空白并丢弃空段。 */
export function normalizeLinkFolderPath(value: string): string {
  return value
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '')
    .join('/')
}

/** 校验规范化后的文件夹路径不包含破坏语法或与 `@用户名/` 混淆的字符。 */
export function isValidLinkFolderPath(value: string): boolean {
  return !FORBIDDEN_PATH_CHARS.test(normalizeLinkFolderPath(value))
}

/** 规范化块 ID：去掉首尾空白与前导 `^`。 */
export function normalizeLinkBlockId(value: string): string {
  return value.trim().replace(/^\^+/, '')
}

/** 校验块 ID 符合受限字符集。 */
export function isValidLinkBlockId(value: string): boolean {
  return BLOCK_ID_PATTERN.test(normalizeLinkBlockId(value))
}

/**
 * 拼装 L1–L4 笔记链接原文：
 * `!?[[@用户名/文件夹/标题^块#锚点|别名]]`。
 *
 * 顺序固定为嵌入前缀、用户名、文件夹路径、标题、块 ID、锚点、别名；
 * 块 ID 或路径非法时对应段不进入结果，别名与标题相同或为空时省略别名段。
 */
export function formatNoteLink(input: NoteLinkInput): string {
  const title = input.title.trim()
  const username = input.username?.trim() ?? ''
  const anchor = sanitizeAnchor(input.anchor ?? '')
  const alias = sanitizeLinkSegment(input.alias ?? '')
  const path = normalizeLinkFolderPath(input.folderPath ?? '')
  const safePath = path !== '' && isValidLinkFolderPath(path) ? path : ''
  const blockId = normalizeLinkBlockId(input.blockId ?? '')
  const safeBlockId = blockId !== '' && isValidLinkBlockId(blockId) ? blockId : ''
  const targetWithPath = safePath === '' ? title : `${safePath}/${title}`
  const target = username === '' ? targetWithPath : `@${username}/${targetWithPath}`
  const blockSegment = safeBlockId === '' ? '' : `^${safeBlockId}`
  const anchorSegment = anchor === '' ? '' : `#${anchor}`
  const aliasSegment = alias === '' || alias === title ? '' : `|${alias}`
  const embedPrefix = input.embed === true ? '!' : ''
  return `${embedPrefix}[[${target}${blockSegment}${anchorSegment}${aliasSegment}]]`
}
