/**
 * 共享笔记单搜索框的符号语法解析。
 *
 * 按空白分词，`@用户名` 精确匹配作者、`#标题` 模糊匹配标题，其余裸词合并为
 * 默认搜索词（匹配标题与正文）；支持双引号与中文引号短语、反斜杠转义，
 * 解析结果与轻量提示均为纯函数派生，不触发任何请求。
 */

/** 单搜索框解析出的三组查询条件，任一项为空字符串表示不传对应参数。 */
export interface SharedSearchConditions {
  author: string
  title: string
  search: string
}

/** 轻量语法提示键，按优先级从高到低排列，组件再映射为 i18n 文案。 */
export type SharedSearchWarningKey =
  | 'warnUnclosedQuote'
  | 'warnEmptyAuthor'
  | 'warnEmptyTitle'
  | 'warnDuplicateAuthor'
  | 'warnDuplicateTitle'

/** 单搜索框解析结果：条件、提示与是否处于搜索模式。 */
export interface SharedSearchResult {
  conditions: SharedSearchConditions
  warnings: SharedSearchWarningKey[]
  hasConditions: boolean
}

const WARNING_PRIORITY: readonly SharedSearchWarningKey[] = [
  'warnUnclosedQuote',
  'warnEmptyAuthor',
  'warnEmptyTitle',
  'warnDuplicateAuthor',
  'warnDuplicateTitle',
]

interface ReadValueResult {
  value: string
  next: number
  unclosed: boolean
}

function charAt(text: string, index: number): string {
  return text.charAt(index)
}

function isWhitespace(char: string): boolean {
  return /\s/.test(char)
}

/**
 * 读取一个词的值：支持引号短语与反斜杠转义。
 *
 * 引号短语未闭合时标记 `unclosed`；非引号词在空白处结束。
 */
function readValue(input: string, start: number): ReadValueResult {
  const opening = charAt(input, start)
  const quoting = opening === '"' || opening === '“'
  const closing = opening === '“' ? '”' : '"'
  let value = ''
  let index = quoting ? start + 1 : start
  while (index < input.length) {
    const char = charAt(input, index)
    if (quoting && char === closing) {
      return { value, next: index + 1, unclosed: false }
    }
    if (!quoting && isWhitespace(char)) {
      break
    }
    if (char === '\\') {
      index += 1
      const escaped = charAt(input, index)
      if (escaped === '') {
        break
      }
      value += escaped
      index += 1
      continue
    }
    value += char
    index += 1
  }
  return { value, next: index, unclosed: quoting }
}

/**
 * 解析单搜索框输入为共享接口查询条件与提示列表。
 *
 * 多个 `@` 或多个 `#` 取首个并记入提示；空条件与未闭合引号忽略该词并提示；
 * 裸词以空格连接为 `search`。`hasConditions` 为假时调用方应回到懒加载树模式。
 */
export function parseSharedSearch(input: string): SharedSearchResult {
  const warnings = new Set<SharedSearchWarningKey>()
  let author = ''
  let title = ''
  const keywords: string[] = []
  let index = 0

  while (index < input.length) {
    while (index < input.length && isWhitespace(charAt(input, index))) {
      index += 1
    }
    if (index >= input.length) {
      break
    }
    let prefix: '@' | '#' | null = null
    const first = charAt(input, index)
    if (first === '@' || first === '#') {
      prefix = first
      index += 1
    }
    const parsed = readValue(input, index)
    index = parsed.next
    if (parsed.unclosed) {
      warnings.add('warnUnclosedQuote')
      continue
    }
    if (prefix === null) {
      if (parsed.value !== '') {
        keywords.push(parsed.value)
      }
      continue
    }
    if (parsed.value === '') {
      warnings.add(prefix === '@' ? 'warnEmptyAuthor' : 'warnEmptyTitle')
      continue
    }
    if (prefix === '@') {
      if (author === '') {
        author = parsed.value
      } else {
        warnings.add('warnDuplicateAuthor')
      }
      continue
    }
    if (title === '') {
      title = parsed.value
    } else {
      warnings.add('warnDuplicateTitle')
    }
  }

  const search = keywords.join(' ')
  return {
    conditions: { author, title, search },
    warnings: WARNING_PRIORITY.filter((key) => warnings.has(key)),
    hasConditions: author !== '' || title !== '' || search !== '',
  }
}
