/**
 * 笔记 `<style>` CSS 黑名单净化模块。
 *
 * 预览渲染在 Shadow DOM 内，选择器作用域已由影子树隔离，因此这里按黑名单放行：
 * 仅剔除「会发起资源请求」与「会把元素浮出原文档流」的两类能力，其余规则保留。
 */
import { findAll, generate, ident, parse, walk, type Declaration } from 'css-tree'

// 会加载外部资源或执行旧式主动内容的 at-rule（连同内容整块丢弃）。
const BLOCKED_AT_RULES = new Set(['import', 'font-face', 'property'])

// 旧式主动内容属性，延续 HTML 白名单的防护口径。
const BLOCKED_PROPERTIES = new Set(['behavior', '-moz-binding', '-ms-behavior'])

// 脱离文档流且可逃出 Shadow DOM 边界（fixed 以视口为包含块）的定位取值。
const BLOCKED_POSITION_VALUES = new Set(['fixed', 'absolute'])

// 会发起资源请求的 CSS 函数；`url()` 覆盖背景图、字体与 content 引图。
const BLOCKED_FUNCTIONS = new Set(['url', 'image', 'image-set', '-webkit-image-set'])

/** 解码 CSS 标识符中的转义并统一小写，避免 `\75 rl` 这类转义绕过黑名单。 */
function normalizedName(raw: string): string {
  return ident.decode(raw).toLowerCase()
}

/** 判断声明值内是否包含会发起资源请求的节点。 */
function valueHasBlockedResource(value: Declaration['value']): boolean {
  let blocked = false
  walk(value, (node) => {
    if (node.type === 'Url') {
      blocked = true
      return
    }
    if (node.type === 'Function' && BLOCKED_FUNCTIONS.has(normalizedName(node.name))) {
      blocked = true
    }
  })
  return blocked
}

/** 判断定位声明是否使用了会脱离文档流的取值。 */
function positionIsOutOfFlow(value: Declaration['value']): boolean {
  let blocked = false
  walk(value, (node) => {
    if (node.type === 'Identifier' && BLOCKED_POSITION_VALUES.has(normalizedName(node.name))) {
      blocked = true
    }
  })
  return blocked
}

/** 判断声明是否命中黑名单：自定义属性、主动内容、脱离文档流定位与资源请求。 */
function isBlockedDeclaration(declaration: Declaration): boolean {
  const property = normalizedName(declaration.property)
  if (property.startsWith('--')) {
    return true
  }
  if (BLOCKED_PROPERTIES.has(property)) {
    return true
  }
  if (property === 'position' && positionIsOutOfFlow(declaration.value)) {
    return true
  }
  return valueHasBlockedResource(declaration.value)
}

/**
 * 净化一段 `<style>` 内的 CSS 文本，返回黑名单过滤后的安全 CSS。
 *
 * 解析失败（语法损坏）时按失效关闭返回空字符串，不落任何半成品样式。
 */
export function sanitizeNoteCss(rawCss: string): string {
  if (rawCss.trim() === '') {
    return ''
  }
  const ast = parse(rawCss, { parseAtrulePrelude: true, parseRulePrelude: true, positions: false })
  walk(ast, {
    visit: 'Atrule',
    enter(node, item, list) {
      if (BLOCKED_AT_RULES.has(normalizedName(node.name))) {
        list.remove(item)
      }
    },
  })
  walk(ast, {
    visit: 'Declaration',
    enter(node, item, list) {
      if (isBlockedDeclaration(node)) {
        list.remove(item)
      }
    },
  })
  walk(ast, {
    visit: 'Rule',
    enter(node, item, list) {
      if (node.block.children.isEmpty) {
        list.remove(item)
      }
    },
  })
  walk(ast, {
    visit: 'Atrule',
    enter(node, item, list) {
      if (node.block?.children.isEmpty === true) {
        list.remove(item)
      }
    },
  })
  // 语法损坏或无法解析的片段会退化成 Raw 节点并原样输出，可能携带被禁能力；
  // 这里按失效关闭整段丢弃，避免畸形 CSS 绕过黑名单。
  if (findAll(ast, (node) => node.type === 'Raw').length > 0) {
    return ''
  }
  return generate(ast).trim()
}

/**
 * 把净化后的 CSS 包进 `@scope`，把作用域限制在单篇笔记的渲染容器内。
 *
 * `to ([data-note-scope])` 会在嵌套嵌入的独立作用域根处终止，避免顶层与嵌入
 * 笔记的样式互相串扰。
 */
export function buildScopedNoteCss(css: string, scopeId: string): string {
  const trimmed = css.trim()
  if (trimmed === '') {
    return ''
  }
  return `@scope ([data-note-scope="${scopeId}"]) to ([data-note-scope]) {${trimmed}}`
}
