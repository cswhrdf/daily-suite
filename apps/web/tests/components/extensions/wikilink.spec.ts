// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { configureHtmlMarkdown } from '@/components/notes/extensions/htmlStyle'
import { configureMathMarkdown } from '@/components/notes/extensions/math'
import { configureMermaidMarkdown } from '@/components/notes/extensions/mermaid'
import {
  configureWikilinkMarkdown,
  type WikilinkResolver,
  type WikilinkSharedResolver,
  type WikilinkTitleResolver,
} from '@/components/notes/extensions/wikilink'

import { createMarkdownParser } from './testUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/wikilink')
  void allure.layer('unit')
  void allure.severity('normal')
})

const knownTitles: WikilinkTitleResolver = (title) => {
  if (title === '目标') {
    return [12]
  }
  if (title === '歧义') {
    return [3, 4]
  }
  if (title === '空数组') {
    return []
  }
  return undefined
}

function renderHtml(content: string, resolver: WikilinkResolver = knownTitles): string {
  const parser = createMarkdownParser((markdownIt) => {
    configureWikilinkMarkdown(markdownIt, resolver)
  })
  return parser.render(content)
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('wiki 链接 Markdown 规则', () => {
  it('唯一命中渲染为带 data-note-id 与 href 的链接', () => {
    const document = parse(renderHtml('[[目标]]'))
    const link = document.querySelector('a.note-wikilink')

    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('/notes?note=12')
    expect(link?.getAttribute('data-note-id')).toBe('12')
    expect(link?.textContent).toBe('目标')
    expect(document.querySelector('.note-wikilink-ambiguous')).toBeNull()
  })

  it('别名只改变显示文本，目标仍按标题解析', () => {
    const document = parse(renderHtml('[[目标|显示文本]]'))
    const link = document.querySelector('a.note-wikilink')

    expect(link?.textContent).toBe('显示文本')
    expect(link?.getAttribute('href')).toBe('/notes?note=12')
    expect(link?.getAttribute('data-note-id')).toBe('12')
  })

  it('歧义标题输出候选列表且不输出 href 与 data-note-id', () => {
    const document = parse(renderHtml('[[歧义|可选]]'))
    const link = document.querySelector('a.note-wikilink-ambiguous')

    expect(link).not.toBeNull()
    expect(link?.getAttribute('data-note-title')).toBe('歧义')
    expect(link?.getAttribute('data-note-ids')).toBe('3,4')
    expect(link?.getAttribute('tabindex')).toBe('0')
    expect(link?.hasAttribute('href')).toBe(false)
    expect(link?.hasAttribute('data-note-id')).toBe(false)
    expect(link?.textContent).toBe('可选')
  })

  it('未命中与空候选列表都降级为失效 span', () => {
    const missing = parse(renderHtml('[[不存在]]'))
    const broken = missing.querySelector('span.note-wikilink-broken')
    expect(broken?.getAttribute('data-note-title')).toBe('不存在')
    expect(broken?.textContent).toBe('不存在')
    expect(missing.querySelector('a.note-wikilink')).toBeNull()

    const empty = parse(renderHtml('[[空数组]]'))
    expect(empty.querySelector('span.note-wikilink-broken')?.textContent).toBe('空数组')
  })

  it('转义标题与别名中的 HTML 特殊字符', () => {
    const titleHtml = renderHtml('[[<script>]]')
    expect(titleHtml).not.toContain('<script>')
    const titleDoc = parse(titleHtml)
    expect(titleDoc.querySelector('script')).toBeNull()
    expect(
      titleDoc.querySelector('span.note-wikilink-broken')?.getAttribute('data-note-title'),
    ).toBe('<script>')

    const labelHtml = renderHtml('[[目标|a"b]]')
    expect(labelHtml).toContain('a&quot;b')
    expect(parse(labelHtml).querySelector('a.note-wikilink')?.textContent).toBe('a"b')

    const ambiguousHtml = renderHtml('[[歧义|<b>]]')
    expect(ambiguousHtml).toContain('&lt;b&gt;')
    expect(parse(ambiguousHtml).querySelector('a.note-wikilink-ambiguous')?.textContent).toBe('<b>')
  })

  it('未闭合与非法语法不渲染为链接', () => {
    for (const content of ['[[未闭合', '[[]]', '[[|b]]', '[[a]b]]']) {
      const document = parse(renderHtml(content))
      expect(document.querySelector('.note-wikilink')).toBeNull()
    }
  })

  it('跨用户引用按共享索引渲染唯一详情链接、歧义与失效', () => {
    const shared: WikilinkSharedResolver = (username, title) => {
      if (username === 'alice' && title === '公开') {
        return [7]
      }
      if (username === 'alice' && title === '重名') {
        return [8, 9]
      }
      if (username === 'empty' && title === '空') {
        return []
      }
      return undefined
    }
    const resolver: WikilinkResolver = { resolveOwn: knownTitles, resolveShared: shared }

    const unique = parse(renderHtml('[[@alice/公开|别名]]', resolver)).querySelector(
      'a.note-wikilink-remote',
    )
    expect(unique?.getAttribute('href')).toBe('/notes/shared/7')
    expect(unique?.getAttribute('data-shared-note-id')).toBe('7')
    expect(unique?.textContent).toBe('别名')
    expect(unique?.classList.contains('note-wikilink-ambiguous')).toBe(false)

    const ambiguous = parse(renderHtml('[[@alice/重名|可选]]', resolver)).querySelector(
      'a.note-wikilink-ambiguous',
    )
    expect(ambiguous?.getAttribute('data-shared-username')).toBe('alice')
    expect(ambiguous?.getAttribute('data-note-title')).toBe('重名')
    expect(ambiguous?.getAttribute('data-note-ids')).toBe('8,9')
    expect(ambiguous?.getAttribute('tabindex')).toBe('0')
    expect(ambiguous?.hasAttribute('href')).toBe(false)
    expect(ambiguous?.hasAttribute('data-shared-note-id')).toBe(false)
    expect(ambiguous?.textContent).toBe('可选')

    const missing = parse(renderHtml('[[@alice/不存在]]', resolver))
    const broken = missing.querySelector('span.note-wikilink-remote.note-wikilink-broken')
    expect(broken?.getAttribute('data-shared-username')).toBe('alice')
    expect(broken?.getAttribute('data-note-title')).toBe('不存在')
    expect(broken?.textContent).toBe('不存在')
    expect(missing.querySelector('a.note-wikilink')).toBeNull()

    const empty = parse(renderHtml('[[@empty/空]]', resolver))
    expect(empty.querySelector('span.note-wikilink-remote.note-wikilink-broken')).not.toBeNull()
  })

  it('当前用户名匹配时按自己的链接渲染并优先使用本人解析器', () => {
    const fallback = parse(
      renderHtml('[[@alice/目标|别名]]', { resolveOwn: knownTitles, currentUsername: 'alice' }),
    )
    const own = fallback.querySelector('a.note-wikilink')
    expect(own?.getAttribute('href')).toBe('/notes?note=12')
    expect(own?.getAttribute('data-note-id')).toBe('12')
    expect(own?.classList.contains('note-wikilink-remote')).toBe(false)
    expect(own?.textContent).toBe('别名')

    const selfIndex = parse(
      renderHtml('[[@alice/目标]]', {
        resolveOwn: knownTitles,
        resolveSelf: () => [99],
        currentUsername: 'alice',
      }),
    )
    expect(selfIndex.querySelector('a.note-wikilink')?.getAttribute('data-note-id')).toBe('99')
    expect(selfIndex.querySelector('.note-wikilink-remote')).toBeNull()
  })

  it('标题与跨用户引用支持锚点并写入 href、data-note-anchor 与歧义节点', () => {
    const resolver: WikilinkResolver = {
      resolveOwn: knownTitles,
      resolveShared: (username, title) => {
        if (username !== 'alice') {
          return undefined
        }
        if (title === '目标') {
          return [7]
        }
        if (title === '重名') {
          return [8, 9]
        }
        return undefined
      },
    }
    const own = parse(renderHtml('[[目标#小节|别名]]', resolver)).querySelector('a.note-wikilink')
    expect(own?.getAttribute('href')).toBe('/notes?note=12&anchor=%E5%B0%8F%E8%8A%82')
    expect(own?.getAttribute('data-note-anchor')).toBe('小节')
    expect(own?.textContent).toBe('别名')

    const ownAmbiguous = parse(renderHtml('[[歧义#小节]]', resolver)).querySelector(
      'a.note-wikilink-ambiguous',
    )
    expect(ownAmbiguous?.getAttribute('data-note-anchor')).toBe('小节')

    const remote = parse(renderHtml('[[@alice/目标#小节|别名]]', resolver)).querySelector(
      'a.note-wikilink-remote',
    )
    expect(remote?.getAttribute('href')).toBe('/notes/shared/7?anchor=%E5%B0%8F%E8%8A%82')
    expect(remote?.getAttribute('data-note-anchor')).toBe('小节')

    const remoteAmbiguous = parse(renderHtml('[[@alice/重名#小节]]', resolver)).querySelector(
      'a.note-wikilink-remote.note-wikilink-ambiguous',
    )
    expect(remoteAmbiguous?.getAttribute('data-note-anchor')).toBe('小节')
  })

  it('未提供共享解析器时对象与函数解析器都把跨用户引用降级为失效', () => {
    const objectResolver = parse(renderHtml('[[@alice/公开]]', { resolveOwn: knownTitles }))
    expect(
      objectResolver.querySelector('span.note-wikilink-remote.note-wikilink-broken'),
    ).not.toBeNull()

    const functionResolver = parse(renderHtml('[[@alice/公开]]', knownTitles))
    expect(
      functionResolver.querySelector('span.note-wikilink-remote.note-wikilink-broken'),
    ).not.toBeNull()
  })

  it('转义跨用户引用中的用户名、标题与别名特殊字符', () => {
    const resolver: WikilinkResolver = { resolveOwn: knownTitles, resolveShared: () => [1] }
    const escaped = renderHtml('[[@a"b/<script>|x&y]]', resolver)
    expect(escaped).not.toContain('<script>')
    expect(parse(escaped).querySelector('a.note-wikilink-remote')?.textContent).toBe('x&y')

    const broken = renderHtml('[[@a"b/<i>]]', { resolveOwn: knownTitles })
    expect(broken).toContain('data-shared-username="a&quot;b"')
    expect(broken).toContain('data-note-title="&lt;i&gt;"')
    expect(parse(broken).querySelector('i')).toBeNull()
  })

  it('重复配置同一解析器时规则保持幂等', () => {
    const html = renderHtml('[[目标]]')
    expect((html.match(/class="note-wikilink"/g) ?? []).length).toBe(1)
    expect(parse(html).querySelectorAll('a.note-wikilink')).toHaveLength(1)
  })

  it('在强调语法与链接标签内仍能推进位置，与数学公式插件互不干扰', () => {
    const emphasized = parse(renderHtml('**[[目标]]**'))
    expect(emphasized.querySelector('strong a.note-wikilink')?.getAttribute('data-note-id')).toBe(
      '12',
    )

    const labelled = parse(renderHtml('[见 [[目标]]](https://example.com)'))
    expect(labelled.querySelector('a.note-wikilink')?.getAttribute('data-note-id')).toBe('12')

    const parser = createMarkdownParser((markdownIt) => {
      configureWikilinkMarkdown(markdownIt, knownTitles)
      configureMathMarkdown(markdownIt)
    })
    const document = parse(parser.render('[[目标]] $x$'))
    expect(document.querySelector('a.note-wikilink')?.getAttribute('data-note-id')).toBe('12')
    expect(document.querySelector('[data-type="math-inline"]')?.getAttribute('data-source')).toBe(
      'x',
    )

    const combined = createMarkdownParser((markdownIt) => {
      configureWikilinkMarkdown(markdownIt, knownTitles)
      configureMathMarkdown(markdownIt)
      configureMermaidMarkdown(markdownIt)
      configureHtmlMarkdown(markdownIt)
    })
    const combinedDoc = parse(
      combined.render(
        '[[目标]] $x$\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n<div class="note-info">提示</div>',
      ),
    )
    expect(combinedDoc.querySelector('a.note-wikilink')?.getAttribute('data-note-id')).toBe('12')
    expect(
      combinedDoc.querySelector('[data-type="math-inline"]')?.getAttribute('data-source'),
    ).toBe('x')
    expect(combinedDoc.querySelector('pre[data-type="mermaid"]')?.textContent).toContain('graph TD')
    expect(combinedDoc.querySelector('[data-note-html-block]')).not.toBeNull()
  })
})
