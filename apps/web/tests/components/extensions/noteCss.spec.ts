import { beforeEach, describe, expect, it } from 'vitest'

import { buildScopedNoteCss, sanitizeNoteCss } from '@/components/notes/extensions/noteCss'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/noteCss')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('noteCss 黑名单净化', () => {
  it('空输入与纯空白返回空字符串', () => {
    expect(sanitizeNoteCss('')).toBe('')
    expect(sanitizeNoteCss('  \n\t ')).toBe('')
  })

  it('保留安全的样式规则、动画与常规函数', () => {
    const css = sanitizeNoteCss(
      'h1 { color: red; display: block; background: linear-gradient(red, blue); }' +
        '@keyframes spin { from { opacity: 0 } to { opacity: 1 } }',
    )

    expect(css).toContain('h1{color:red;display:block')
    expect(css).toContain('linear-gradient(red,blue)')
    expect(css).toContain('@keyframes spin')
  })

  it('丢弃 @import、@font-face 与 @property 及其内容', () => {
    const css = sanitizeNoteCss(
      '@import url("x.css");@font-face { font-family: x; src: url("x.woff"); }' +
        '@property --p { syntax: "*"; inherits: false; initial-value: fixed; }' +
        'h1 { color: red }',
    )

    expect(css).not.toContain('@import')
    expect(css).not.toContain('@font-face')
    expect(css).not.toContain('@property')
    expect(css).toContain('h1{color:red}')
  })

  it('丢弃所有会发起资源请求的 url 与 image-set 声明', () => {
    const css = sanitizeNoteCss(
      'a { background-image: url("a.png"); background: image-set("a.png" 1x);' +
        ' border-image: -webkit-image-set("b.png" 1x); background: image("c.png");' +
        ' content: url(x); color: red; }',
    )

    expect(css).not.toContain('url')
    expect(css).not.toContain('image-set')
    expect(css).not.toContain('image(')
    expect(css).toBe('a{color:red}')
  })

  it('解码转义标识符并丢弃资源函数、主动内容与自定义属性', () => {
    const css = sanitizeNoteCss(
      'a { color: \\75 rl(x); behavior: url("x.htc"); -moz-binding: url("x.xml");' +
        ' -ms-behavior: url("x.htc"); --pos: fixed; color: blue; }',
    )

    expect(css).toBe('a{color:blue}')
  })

  it('丢弃脱离文档流的定位取值并保留 relative、sticky 与变量引用', () => {
    const css = sanitizeNoteCss(
      'a { position: fixed; } b { position: absolute; } c { position: relative; }' +
        ' d { position: sticky; } e { position: var(--p); }',
    )

    expect(css).not.toContain('fixed')
    expect(css).not.toContain('absolute')
    expect(css).toContain('c{position:relative}')
    expect(css).toContain('d{position:sticky}')
    expect(css).toContain('e{position:var(--p)}')
  })

  it('清理空规则与空 at-rule，并保留无块 at-rule', () => {
    expect(sanitizeNoteCss('div { position: fixed; }')).toBe('')
    expect(sanitizeNoteCss('@media screen { div { position: fixed } }')).toBe('')
    expect(sanitizeNoteCss('@charset "UTF-8";')).toContain('@charset')
  })

  it('含无法解析片段时失效关闭丢弃整段 CSS', () => {
    expect(sanitizeNoteCss('a { ??? position: fixed }')).toBe('')
    expect(sanitizeNoteCss('a { color: ??? }')).toBe('')
  })
})

describe('noteCss 作用域包装', () => {
  it('空 CSS 不生成 @scope，非空 CSS 按笔记作用域包裹', () => {
    expect(buildScopedNoteCss('  ', 'note-scope-1')).toBe('')
    expect(buildScopedNoteCss(' h1{color:red} ', 'note-scope-1')).toBe(
      '@scope ([data-note-scope="note-scope-1"]) to ([data-note-scope]) {h1{color:red}}',
    )
  })
})
