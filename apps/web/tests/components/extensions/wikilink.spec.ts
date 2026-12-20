// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { configureHtmlMarkdown } from '@/components/notes/extensions/htmlStyle'
import { configureMathMarkdown } from '@/components/notes/extensions/math'
import { configureMermaidMarkdown } from '@/components/notes/extensions/mermaid'
import {
  configureWikilinkMarkdown,
  type WikilinkResolver,
  type WikilinkResolvers,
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

    const ownOrdinal = parse(renderHtml('[[目标#小节#2|别名]]', resolver)).querySelector(
      'a.note-wikilink',
    )
    expect(ownOrdinal?.getAttribute('href')).toBe('/notes?note=12&anchor=%E5%B0%8F%E8%8A%82%232')
    expect(ownOrdinal?.getAttribute('data-note-anchor')).toBe('小节#2')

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

function blockResolver(
  status: 'ok' | 'missing' | 'duplicate' | 'unknown',
  calls: { kind: string; id: number; blockId: string }[] = [],
): WikilinkResolvers {
  return {
    resolveOwn: knownTitles,
    resolveShared: (username, title) => {
      if (username === 'alice' && title === '公开') {
        return [7]
      }
      if (username === 'alice' && title === '重名') {
        return [8, 9]
      }
      return undefined
    },
    currentUsername: 'me',
    checkBlock: (target, blockId) => {
      calls.push({ kind: target.kind, id: target.id, blockId })
      return status
    },
  }
}

describe('L2–L4 扩展渲染', () => {
  it('路径标题完整交给解析器，解析层可按完整标题或文件夹路径命中', () => {
    const resolver: WikilinkResolver = {
      resolveOwn: (title) => (title === '目录/目标' ? [12] : knownTitles(title)),
    }
    const link = parse(renderHtml('[[目录/目标|别名]]', resolver)).querySelector('a.note-wikilink')
    expect(link?.getAttribute('data-note-id')).toBe('12')
    expect(link?.textContent).toBe('别名')
  })

  it('块引用渲染块标记、查询参数并校验缺失/重复状态', () => {
    const calls: { kind: string; id: number; blockId: string }[] = []
    const doc = parse(renderHtml('[[目标^blk#小节|别名]]', blockResolver('ok', calls)))
    const link = doc.querySelector('a.note-wikilink.note-wikilink-block')
    expect(link?.getAttribute('href')).toBe('/notes?note=12&anchor=%E5%B0%8F%E8%8A%82&block=blk')
    expect(link?.getAttribute('data-note-block')).toBe('blk')
    expect(link?.getAttribute('data-note-anchor')).toBe('小节')
    expect(link?.textContent).toBe('别名^')
    const marker = link?.querySelector('.note-wikilink-block-marker')
    expect(marker?.getAttribute('aria-hidden')).toBe('true')
    expect(marker?.textContent).toBe('^')
    expect(calls).toEqual([{ kind: 'own', id: 12, blockId: 'blk' }])

    const missing = parse(renderHtml('[[目标^blk]]', blockResolver('missing')))
    const broken = missing.querySelector('span.note-wikilink-broken.note-wikilink-block')
    expect(broken?.getAttribute('data-note-block')).toBe('blk')
    expect(broken?.textContent).toBe('目标^')
    expect(missing.querySelector('a.note-wikilink')).toBeNull()

    const duplicate = parse(renderHtml('[[目标^blk]]', blockResolver('duplicate')))
    const ambiguous = duplicate.querySelector('span.note-wikilink-block-ambiguous')
    expect(ambiguous?.getAttribute('data-note-block')).toBe('blk')
    expect(ambiguous?.classList.contains('note-wikilink-broken')).toBe(false)

    const unknown = parse(renderHtml('[[目标^blk]]', blockResolver('unknown')))
    expect(unknown.querySelector('a.note-wikilink-block')?.getAttribute('data-note-block')).toBe(
      'blk',
    )

    const withoutChecker = parse(renderHtml('[[目标^blk]]', knownTitles))
    expect(withoutChecker.querySelector('a.note-wikilink-block')).not.toBeNull()
  })

  it('跨用户块引用、歧义块引用与当前用户块引用按各自目标校验', () => {
    const calls: { kind: string; id: number; blockId: string }[] = []
    const remote = parse(renderHtml('[[@alice/公开^blk]]', blockResolver('ok', calls)))
    const link = remote.querySelector('a.note-wikilink-remote.note-wikilink-block')
    expect(link?.getAttribute('href')).toBe('/notes/shared/7?block=blk')
    expect(link?.getAttribute('data-shared-note-id')).toBe('7')
    expect(calls).toEqual([{ kind: 'shared', id: 7, blockId: 'blk' }])

    const missing = parse(renderHtml('[[@alice/公开^blk]]', blockResolver('missing')))
    expect(
      missing.querySelector('span.note-wikilink-remote.note-wikilink-broken.note-wikilink-block'),
    ).not.toBeNull()
    const duplicate = parse(renderHtml('[[@alice/公开^blk]]', blockResolver('duplicate')))
    expect(
      duplicate.querySelector('span.note-wikilink-remote.note-wikilink-block-ambiguous'),
    ).not.toBeNull()

    const ambiguousNote = parse(renderHtml('[[歧义^blk]]', blockResolver('ok')))
    const ambiguousLink = ambiguousNote.querySelector('a.note-wikilink-ambiguous')
    expect(ambiguousLink?.classList.contains('note-wikilink-block')).toBe(true)
    expect(ambiguousLink?.getAttribute('data-note-block')).toBe('blk')

    const selfCalls: { kind: string; id: number; blockId: string }[] = []
    const self = parse(renderHtml('[[@me/目标^blk]]', blockResolver('ok', selfCalls)))
    const selfLink = self.querySelector('a.note-wikilink-block')
    expect(selfLink?.classList.contains('note-wikilink-remote')).toBe(false)
    expect(selfCalls).toEqual([{ kind: 'own', id: 12, blockId: 'blk' }])
  })

  it('嵌入链接渲染占位 figure，区分自己、跨用户与未解析原因', () => {
    const own = parse(renderHtml('![[目标]]'))
    const ownFigure = own.querySelector('figure.note-embed')
    expect(ownFigure?.getAttribute('data-note-embed')).toBe('true')
    expect(ownFigure?.getAttribute('data-embed-kind')).toBe('own')
    expect(ownFigure?.getAttribute('data-note-id')).toBe('12')
    expect(ownFigure?.getAttribute('data-embed-state')).toBe('loading')
    expect(ownFigure?.getAttribute('data-embed-title')).toBe('目标')
    expect(ownFigure?.getAttribute('data-embed-label')).toBe('目标')
    expect(own.body.textContent).not.toContain('!')

    const aliased = parse(renderHtml('![[目标#小节|别名]]')).querySelector('figure.note-embed')
    expect(aliased?.getAttribute('data-embed-anchor')).toBe('小节')
    expect(aliased?.getAttribute('data-embed-label')).toBe('别名')

    const ordinalEmbed = parse(renderHtml('![[目标#小节#2|别名]]')).querySelector(
      'figure.note-embed',
    )
    expect(ordinalEmbed?.getAttribute('data-embed-anchor')).toBe('小节#2')

    const blockTarget = parse(renderHtml('![[目标^blk]]')).querySelector('figure.note-embed')
    expect(blockTarget?.getAttribute('data-note-id')).toBe('12')
    expect(blockTarget?.getAttribute('data-embed-block')).toBe('blk')
    expect(blockTarget?.hasAttribute('data-note-block')).toBe(false)
    const blockWithAnchor = parse(renderHtml('![[目标^blk#小节|别名]]')).querySelector(
      'figure.note-embed',
    )
    expect(blockWithAnchor?.getAttribute('data-embed-anchor')).toBe('小节')
    expect(blockWithAnchor?.getAttribute('data-embed-block')).toBe('blk')

    const missing = parse(renderHtml('![[不存在]]')).querySelector('figure.note-embed')
    expect(missing?.getAttribute('data-embed-kind')).toBe('unresolved')
    expect(missing?.getAttribute('data-embed-reason')).toBe('missing')
    const ambiguous = parse(renderHtml('![[歧义]]')).querySelector('figure.note-embed')
    expect(ambiguous?.getAttribute('data-embed-reason')).toBe('ambiguous')
    const empty = parse(renderHtml('![[空数组]]')).querySelector('figure.note-embed')
    expect(empty?.getAttribute('data-embed-reason')).toBe('missing')
  })

  it('跨用户嵌入与当前用户嵌入按共享索引/本人索引渲染', () => {
    const resolver: WikilinkResolvers = {
      resolveOwn: knownTitles,
      resolveSelf: () => [99],
      resolveShared: (username, title) => {
        if (username === 'alice' && title === '公开') {
          return [7]
        }
        if (username === 'alice' && title === '重名') {
          return [8, 9]
        }
        return undefined
      },
      currentUsername: 'me',
    }
    const shared = parse(renderHtml('![[@alice/公开|别名]]', resolver)).querySelector(
      'figure.note-embed',
    )
    expect(shared?.getAttribute('data-embed-kind')).toBe('shared')
    expect(shared?.getAttribute('data-shared-note-id')).toBe('7')
    expect(shared?.getAttribute('data-embed-username')).toBe('alice')
    expect(shared?.getAttribute('data-embed-label')).toBe('别名')

    const ambiguous = parse(renderHtml('![[@alice/重名]]', resolver)).querySelector(
      'figure.note-embed',
    )
    expect(ambiguous?.getAttribute('data-embed-kind')).toBe('unresolved')
    expect(ambiguous?.getAttribute('data-embed-reason')).toBe('ambiguous')

    const missing = parse(renderHtml('![[@alice/不存在]]', resolver)).querySelector(
      'figure.note-embed',
    )
    expect(missing?.getAttribute('data-embed-reason')).toBe('missing')

    const noShared = parse(
      renderHtml('![[@alice/公开]]', { resolveOwn: knownTitles, currentUsername: 'me' }),
    ).querySelector('figure.note-embed')
    expect(noShared?.getAttribute('data-embed-reason')).toBe('missing')

    const self = parse(renderHtml('![[@me/目标]]', resolver)).querySelector('figure.note-embed')
    expect(self?.getAttribute('data-embed-kind')).toBe('own')
    expect(self?.getAttribute('data-note-id')).toBe('99')

    const selfFallback = parse(
      renderHtml('![[@me/目标]]', { resolveOwn: knownTitles, currentUsername: 'me' }),
    ).querySelector('figure.note-embed')
    expect(selfFallback?.getAttribute('data-note-id')).toBe('12')
  })

  it('非法嵌入不渲染 figure，普通 Markdown 图片不受影响', () => {
    expect(parse(renderHtml('![[|b]]')).querySelector('figure.note-embed')).toBeNull()
    const image = parse(renderHtml('![图](https://example.com/a.png)'))
    expect(image.querySelector('figure.note-embed')).toBeNull()
    expect(image.querySelector('img')?.getAttribute('alt')).toBe('图')
  })
})
