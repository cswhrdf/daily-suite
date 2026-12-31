// @vitest-environment jsdom
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import NotePreview from '@/components/notes/NotePreview.vue'
import {
  PLUGIN_KEY_HTML_STYLE,
  PLUGIN_KEY_MATH,
  PLUGIN_KEY_MERMAID,
} from '@/components/notes/extensions'
import vuetify from '@/plugins/vuetify'
import { THEME_COLORS } from '@/theme/colors'
import { MERMAID_FONT_FAMILY, resolveMermaidThemeVariables } from '@/utils/mermaidTheme'

const mermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn<(config: Record<string, unknown>) => void>(),
  render: vi.fn<(id: string, source: string) => Promise<{ svg: string }>>(),
}))

vi.mock('mermaid', () => ({
  default: {
    initialize: mermaidMocks.initialize,
    render: mermaidMocks.render,
  },
}))

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NotePreview')
  void allure.layer('unit')
  void allure.severity('normal')
  mermaidMocks.initialize.mockReset()
  mermaidMocks.render.mockReset()
  mermaidMocks.render.mockResolvedValue({ svg: '<svg><text>流程图</text></svg>' })
})

afterEach(() => {
  document.body.innerHTML = ''
})

type PreviewWrapper = ReturnType<typeof mount<typeof NotePreview>>

/** 预览正文已迁入 Shadow DOM，把查询方法代理到影子树内的内容容器。 */
function withShadowContent(wrapper: PreviewWrapper): PreviewWrapper {
  const host = wrapper.find('[data-test="note-preview"]').element
  const content = host.shadowRoot?.querySelector<HTMLElement>('[data-note-preview-content]')
  if (content === undefined || content === null) {
    return wrapper
  }
  const dom = new DOMWrapper(content)
  return new Proxy(wrapper, {
    get(target, property): unknown {
      if (property === 'get') {
        return (selector: string): unknown => {
          const scoped = dom.find(selector)
          return scoped.exists() ? scoped : target.get(selector)
        }
      }
      if (property === 'find') {
        return (selector: string): unknown => {
          const scoped = dom.find(selector)
          return scoped.exists() ? scoped : target.find(selector)
        }
      }
      if (property === 'findAll') {
        return (selector: string): unknown => {
          const scoped = dom.findAll(selector)
          return scoped.length > 0 ? scoped : target.findAll(selector)
        }
      }
      if (property === 'text') {
        return (): string => dom.text()
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value
    },
  })
}

async function mountPreview(
  content: string,
  pluginKeys: readonly string[] = [],
  noteIndex?: ReadonlyMap<string, readonly number[]>,
  sharedIndex?: ReadonlyMap<string, readonly number[]>,
  currentUsername?: string,
  selfIndex?: ReadonlyMap<string, readonly number[]>,
): Promise<ReturnType<typeof mount<typeof NotePreview>>> {
  const props: {
    content: string
    pluginKeys: readonly string[]
    noteIndex?: ReadonlyMap<string, readonly number[]>
    sharedIndex?: ReadonlyMap<string, readonly number[]>
    currentUsername?: string
    selfIndex?: ReadonlyMap<string, readonly number[]>
  } = { content, pluginKeys }
  if (noteIndex !== undefined) {
    props.noteIndex = noteIndex
  }
  if (sharedIndex !== undefined) {
    props.sharedIndex = sharedIndex
  }
  if (currentUsername !== undefined) {
    props.currentUsername = currentUsername
  }
  if (selfIndex !== undefined) {
    props.selfIndex = selfIndex
  }
  const wrapper = mount(NotePreview, {
    attachTo: document.body,
    props,
  })
  await flushPromises()
  return withShadowContent(wrapper)
}

describe('NotePreview', () => {
  it('渲染基础 Markdown、默认转义 HTML，并实时跟随内容更新', async () => {
    const wrapper = await mountPreview(
      '# 标题\n\n**加粗** 与 [链接](https://example.com)\n\n<div class="note-info">原始 HTML</div>',
    )

    expect(wrapper.get('h1').text()).toBe('标题')
    expect(wrapper.get('strong').text()).toBe('加粗')
    expect(wrapper.get('a').attributes('href')).toBe('https://example.com')
    expect(wrapper.find('.note-info').exists()).toBe(false)
    expect(wrapper.text()).toContain('<div class="note-info">原始 HTML</div>')
    expect(wrapper.get('[data-test="note-preview"]').attributes('aria-label')).toBe(
      '只读 Markdown 预览',
    )

    await wrapper.setProps({ content: '## 已更新\n\n新正文' })
    await flushPromises()
    expect(wrapper.find('h1').exists()).toBe(false)
    expect(wrapper.get('h2').text()).toBe('已更新')
    expect(wrapper.text()).toContain('新正文')
    wrapper.unmount()
  })

  it('预览根挂载 aria-live 块定位播报区域且重渲染后保留同一节点', async () => {
    const wrapper = await mountPreview('第一段')
    const region = wrapper.get('[data-test="note-block-announce"]')
    expect(region.attributes('aria-live')).toBe('polite')
    expect(region.attributes('aria-atomic')).toBe('true')
    expect(region.classes()).toContain('note-preview-announce')

    await wrapper.setProps({ content: '第二段' })
    await flushPromises()
    const updated = wrapper.get('[data-test="note-block-announce"]')
    expect(updated.element).toBe(region.element)
    expect(wrapper.text()).toContain('第二段')
    wrapper.unmount()
  })

  it('按插件渲染行内、块级及未闭合公式，未启用时保留源文本', async () => {
    const source = '行内 $x^2$\n\n$$\n\\frac{a}{b}\n$$\n\n$$\n未闭合'
    const plain = await mountPreview(source)
    expect(plain.find('[data-type="math-inline"]').exists()).toBe(false)
    expect(plain.text()).toContain('$x^2$')
    plain.unmount()

    const wrapper = await mountPreview(source, [PLUGIN_KEY_MATH])
    expect(wrapper.find('.note-math-inline .katex').exists()).toBe(true)
    expect(wrapper.get('[data-type="math-inline"]').attributes('data-source')).toBe('x^2')
    expect(wrapper.find('.note-math-block .katex').exists()).toBe(true)
    expect(wrapper.get('[data-type="math-block"]').attributes('data-source')).toContain(
      '\\frac{a}{b}',
    )
    expect(wrapper.get('[data-type="math-unclosed-block"]').text()).toContain('未闭合')
    wrapper.unmount()
  })

  it('html_style 仅放行白名单结构并清除危险标签、属性与类名', async () => {
    const wrapper = await mountPreview(
      '<div class="note-info foreign" style="color:red" onclick="bad()"><span class="note-highlight">提示</span><script>bad()</script><img src="x" onerror="bad()"></div>',
      [PLUGIN_KEY_HTML_STYLE],
    )

    const info = wrapper.get('.note-info')
    expect(info.text()).toContain('提示')
    expect(info.attributes('class')).toBe('note-info')
    expect(info.attributes('style')).toBeUndefined()
    expect(info.attributes('onclick')).toBeUndefined()
    expect(wrapper.find('.note-highlight').exists()).toBe(true)
    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.find('img').exists()).toBe(false)
    wrapper.unmount()
  })

  it('绑定样式经净化与作用域隔离后注入，清空列表后移除', async () => {
    const wrapper = mount(NotePreview, {
      attachTo: document.body,
      props: {
        content: '# 标题',
        resolvedStyleCssList: [
          '.note-card{color:red}',
          'p{background-image:url(x.png);position:fixed}',
          '   ',
        ],
      },
    })
    await flushPromises()
    const host = wrapper.find('[data-test="note-preview"]').element
    const shadow = host.shadowRoot
    const boundStyles = [...(shadow?.querySelectorAll('style[data-bound-style]') ?? [])]
    expect(boundStyles).toHaveLength(1)
    const styleText = boundStyles[0]?.textContent ?? ''
    const root = shadow?.querySelector<HTMLElement>('[data-note-preview-content]')
    const scopeId = root?.dataset['noteScope'] ?? ''
    expect(styleText).toContain('@scope')
    expect(styleText).toContain(`[data-note-scope="${scopeId}"]`)
    expect(styleText).toContain('.note-card{color:red}')
    expect(styleText).not.toContain('url')
    expect(styleText).not.toContain('fixed')

    await wrapper.setProps({ resolvedStyleCssList: [] })
    await flushPromises()
    expect(host.shadowRoot?.querySelector('style[data-bound-style]')).toBeNull()
    wrapper.unmount()
  })

  it('html_style 的 style 块经净化后注入影子树，内容不再落于 light DOM', async () => {
    const wrapper = await mountPreview(
      '<style>h1 { color: red; }</style>\n\n# 标题\n\n<style>p { background-image: url(x.png); position: fixed; }</style>',
      [PLUGIN_KEY_HTML_STYLE],
    )
    const host = wrapper.find('[data-test="note-preview"]').element as HTMLElement
    const shadow = host.shadowRoot
    expect(shadow).not.toBeNull()
    expect(host.children).toHaveLength(0)
    expect(wrapper.get('h1').text()).toBe('标题')
    const scopeStyles = [...(shadow?.querySelectorAll('style[data-note-scope-style]') ?? [])]
    expect(scopeStyles).toHaveLength(1)
    const styleText = scopeStyles[0]?.textContent ?? ''
    expect(styleText).toContain('@scope')
    expect(styleText).toContain('h1{color:red}')
    expect(styleText).not.toContain('url')
    expect(styleText).not.toContain('fixed')
    const content = shadow?.querySelector<HTMLElement>('[data-note-preview-content]')
    const rootScope = content?.dataset['noteScope'] ?? ''
    expect(rootScope).not.toBe('')
    expect(styleText).toContain(`[data-note-scope="${rootScope}"]`)
    expect(document.querySelector('style[data-note-scope-style]')).toBeNull()
    wrapper.unmount()
  })

  it('预览内容更新时替换旧的作用域样式', async () => {
    const wrapper = await mountPreview('<style>h1{color:red}</style>\n\n# 一', [
      PLUGIN_KEY_HTML_STYLE,
    ])
    const host = wrapper.find('[data-test="note-preview"]').element
    expect(host.shadowRoot?.querySelectorAll('style[data-note-scope-style]')).toHaveLength(1)

    await wrapper.setProps({ content: '<style>h1{color:blue}</style>\n\n# 二' })
    await flushPromises()

    const styles = [...(host.shadowRoot?.querySelectorAll('style[data-note-scope-style]') ?? [])]
    expect(styles).toHaveLength(1)
    expect(styles[0]?.textContent).toContain('h1{color:blue}')
    expect(styles[0]?.textContent).not.toContain('h1{color:red}')
    wrapper.unmount()
  })

  it('Mermaid 严格模式渲染并净化 SVG，普通代码块不触发图表', async () => {
    mermaidMocks.render.mockResolvedValueOnce({
      svg: '<svg><text>流程图</text><script>bad()</script></svg>',
    })
    const wrapper = await mountPreview(
      '```mermaid\ngraph TD\n  A-->B\n```\n\n```ts\nconst value = 1\n```',
      [PLUGIN_KEY_MERMAID],
    )
    await vi.waitFor(() => {
      expect(wrapper.get('.note-mermaid').attributes('data-status')).toBe('ready')
    })

    expect(mermaidMocks.initialize).toHaveBeenCalledWith({
      theme: 'base',
      securityLevel: 'strict',
      startOnLoad: false,
      htmlLabels: false,
      fontFamily: MERMAID_FONT_FAMILY,
      themeVariables: resolveMermaidThemeVariables(THEME_COLORS.light),
    })
    expect(mermaidMocks.render).toHaveBeenCalledWith(
      expect.stringMatching(/^note-preview-mermaid-\d+-\d+$/),
      'graph TD\n  A-->B',
    )
    expect(wrapper.find('.note-mermaid-preview svg').exists()).toBe(true)
    expect(wrapper.find('.note-mermaid-preview script').exists()).toBe(false)
    expect(wrapper.get('.note-mermaid-source').text()).toBe('graph TD\n  A-->B')
    expect(wrapper.find('code.language-ts').exists()).toBe(true)
    expect(mermaidMocks.render).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('Mermaid 渲染失败显示错误条，仅 Error 附带原始异常消息', async () => {
    mermaidMocks.render.mockReset()
    mermaidMocks.render
      .mockRejectedValueOnce(new Error('Mermaid 语法错误'))
      .mockRejectedValueOnce('未知失败')
    const wrapper = await mountPreview(
      '```mermaid\ninvalid\n```\n\n```mermaid\nstill invalid\n```',
      [PLUGIN_KEY_MERMAID],
    )
    await vi.waitFor(() => {
      expect(wrapper.findAll('.note-mermaid[data-status="error"]')).toHaveLength(2)
    })

    const bars = wrapper.findAll('.note-mermaid-error')
    expect(bars).toHaveLength(2)
    expect(bars[0]?.find('.note-mermaid-error-icon svg').exists()).toBe(true)
    expect(bars[0]?.text()).toBe('图表渲染失败。Mermaid 语法错误')
    expect(bars[0]?.find('.note-mermaid-error-detail').text()).toBe('Mermaid 语法错误')
    expect(bars[1]?.text()).toBe('图表渲染失败。')
    expect(bars[1]?.find('.note-mermaid-error-detail').exists()).toBe(false)
    expect(wrapper.find('.note-mermaid-preview > svg').exists()).toBe(false)
    wrapper.unmount()
  })

  it('切换主题后按当前主题颜色重新初始化并渲染 Mermaid', async () => {
    const wrapper = await mountPreview('```mermaid\ngraph TD\n  A-->B\n```', [PLUGIN_KEY_MERMAID])
    await vi.waitFor(() => {
      expect(wrapper.get('.note-mermaid').attributes('data-status')).toBe('ready')
    })
    expect(mermaidMocks.render).toHaveBeenCalledTimes(1)

    await vuetify.theme.change('dark')
    await vi.waitFor(() => {
      expect(mermaidMocks.render).toHaveBeenCalledTimes(2)
    })
    expect(mermaidMocks.initialize).toHaveBeenLastCalledWith({
      theme: 'base',
      securityLevel: 'strict',
      startOnLoad: false,
      htmlLabels: false,
      fontFamily: MERMAID_FONT_FAMILY,
      themeVariables: resolveMermaidThemeVariables(THEME_COLORS.dark),
    })

    await vuetify.theme.change('light')
    wrapper.unmount()
  })

  it('传入标题索引时渲染互链并触发 open-note 且阻止默认跳转', async () => {
    const wrapper = await mountPreview('[[目标]]', [], new Map([['目标', [12]]]))
    const link = wrapper.get('a.note-wikilink')
    expect(link.attributes('data-note-id')).toBe('12')
    expect(link.attributes('href')).toBe('/notes?note=12')

    const preventDefault = vi.spyOn(Event.prototype, 'preventDefault')
    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-note')).toEqual([[12]])
    expect(preventDefault).toHaveBeenCalled()
    preventDefault.mockRestore()
    wrapper.unmount()
  })

  it('歧义标题点击触发 ambiguous-title 并携带候选列表', async () => {
    const wrapper = await mountPreview('[[重名|别名]]', [], new Map([['重名', [3, 4]]]))
    const link = wrapper.get('a.note-wikilink-ambiguous')
    expect(link.attributes('data-note-ids')).toBe('3,4')
    expect(link.attributes('href')).toBeUndefined()

    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('ambiguous-title')).toEqual([['重名', [3, 4]]])
    expect(wrapper.emitted('open-note')).toBeUndefined()
    wrapper.unmount()
  })

  it('未传标题索引时降级为失效链接且点击不触发事件', async () => {
    const wrapper = await mountPreview('[[目标]]')
    const broken = wrapper.get('span.note-wikilink-broken')
    expect(broken.text()).toBe('目标')

    broken.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-note')).toBeUndefined()
    expect(wrapper.emitted('ambiguous-title')).toBeUndefined()
    wrapper.unmount()
  })

  it('共享索引唯一命中时渲染跨用户链接并触发 open-shared-note', async () => {
    const wrapper = await mountPreview(
      '[[@alice/公开|别名]]',
      [],
      undefined,
      new Map([['alice\u0000公开', [7]]]),
    )
    const link = wrapper.get('a.note-wikilink-remote')
    expect(link.attributes('data-shared-note-id')).toBe('7')
    expect(link.attributes('href')).toBe('/notes/shared/7')
    expect(link.text()).toBe('别名')

    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-shared-note')).toEqual([[7]])
    expect(wrapper.emitted('open-note')).toBeUndefined()
    expect(wrapper.emitted('open-shared-search')).toBeUndefined()
    wrapper.unmount()
  })

  it('共享索引歧义时点击跨用户引用触发 open-shared-search 携带作者与标题', async () => {
    const wrapper = await mountPreview(
      '[[@alice/重名]]',
      [],
      undefined,
      new Map([['alice\u0000重名', [8, 9]]]),
    )
    const link = wrapper.get('a.note-wikilink-remote.note-wikilink-ambiguous')
    expect(link.attributes('data-shared-username')).toBe('alice')
    expect(link.attributes('data-note-title')).toBe('重名')
    expect(link.attributes('data-note-ids')).toBe('8,9')
    expect(link.attributes('href')).toBeUndefined()

    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-shared-search')).toEqual([['alice', '重名']])
    expect(wrapper.emitted('open-shared-note')).toBeUndefined()
    expect(wrapper.emitted('ambiguous-title')).toBeUndefined()
    wrapper.unmount()
  })

  it('带锚点的自己、共享与歧义链接点击时携带锚点，空锚点按无锚点处理', async () => {
    const own = await mountPreview('[[目标#小节]]', [], new Map([['目标', [12]]]))
    own
      .get('a.note-wikilink')
      .element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(own.emitted('open-note')).toEqual([[12, '小节']])
    own.unmount()

    const shared = await mountPreview(
      '[[@alice/公开#小节]]',
      [],
      undefined,
      new Map([['alice\u0000公开', [7]]]),
    )
    shared
      .get('a.note-wikilink-remote')
      .element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(shared.emitted('open-shared-note')).toEqual([[7, '小节']])
    shared.unmount()

    const ambiguous = await mountPreview('[[重名#小节]]', [], new Map([['重名', [3, 4]]]))
    ambiguous
      .get('a.note-wikilink-ambiguous')
      .element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(ambiguous.emitted('ambiguous-title')).toEqual([['重名', [3, 4], '小节']])
    ambiguous.unmount()

    const emptyAnchor = await mountPreview('纯文本')
    const preview = emptyAnchor.get('[data-test="note-preview"]').element
    preview.innerHTML = '<a class="note-wikilink" data-note-id="5" data-note-anchor="">目标</a>'
    preview
      .querySelector('a.note-wikilink')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(emptyAnchor.emitted('open-note')).toEqual([[5]])
    emptyAnchor.unmount()
  })

  it('当前用户名的跨用户引用按自己的链接解析，并使用 selfIndex 中的主键', async () => {
    const wrapper = await mountPreview(
      '[[@alice/目标|别名]]',
      [],
      new Map(),
      undefined,
      'alice',
      new Map([['目标', [21]]]),
    )
    const own = wrapper.get('a.note-wikilink')
    expect(own.classes()).not.toContain('note-wikilink-remote')
    expect(own.attributes('href')).toBe('/notes?note=21')
    expect(own.attributes('data-note-id')).toBe('21')
    expect(own.text()).toBe('别名')

    own.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-note')).toEqual([[21]])
    expect(wrapper.find('.note-wikilink-remote').exists()).toBe(false)
    wrapper.unmount()
  })

  it('共享索引未命中时跨用户引用降级为失效样式且点击不触发事件', async () => {
    const wrapper = await mountPreview('[[@alice/不存在]]', [], undefined, new Map())
    const broken = wrapper.get('span.note-wikilink-remote.note-wikilink-broken')
    expect(broken.text()).toBe('不存在')
    expect(wrapper.find('a.note-wikilink').exists()).toBe(false)

    broken.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-shared-note')).toBeUndefined()
    expect(wrapper.emitted('open-shared-search')).toBeUndefined()
    expect(wrapper.emitted('open-note')).toBeUndefined()
    wrapper.unmount()
  })

  it('点击非链接正文元素时不触发事件且不抛错', async () => {
    const wrapper = await mountPreview('**加粗**')
    const strong = wrapper.get('strong')
    expect(() => {
      strong.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }).not.toThrow()
    await flushPromises()
    expect(wrapper.emitted('open-note')).toBeUndefined()
    expect(wrapper.emitted('ambiguous-title')).toBeUndefined()
    wrapper.unmount()
  })

  it('点击缺少 data 属性的链接时携带空标题与空候选列表安全降级', async () => {
    const wrapper = await mountPreview('纯文本')
    const preview = wrapper.get('[data-test="note-preview"]').element
    preview.innerHTML = '<a class="note-wikilink">无属性</a>'

    const anchor = preview.querySelector('a.note-wikilink')
    expect(anchor).not.toBeNull()
    anchor?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-note')).toBeUndefined()
    expect(wrapper.emitted('ambiguous-title')).toEqual([['', []]])
    wrapper.unmount()
  })

  it('内容更新后丢弃迟到的 Mermaid 结果', async () => {
    let resolveRender: ((result: { svg: string }) => void) | undefined
    mermaidMocks.render.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRender = resolve
      }),
    )
    const wrapper = await mountPreview('```mermaid\ngraph LR\n  A-->B\n```', [PLUGIN_KEY_MERMAID])
    const stale = wrapper.get('.note-mermaid-preview')

    await wrapper.setProps({ content: '## 新内容' })
    await flushPromises()
    resolveRender?.({ svg: '<svg><text>迟到结果</text></svg>' })
    await flushPromises()

    expect(wrapper.get('h2').text()).toBe('新内容')
    expect(wrapper.text()).not.toContain('迟到结果')
    expect(stale.element.innerHTML).toBe('')
    wrapper.unmount()
  })
})

interface PreviewExtras {
  noteIndex?: ReadonlyMap<string, readonly number[]>
  sharedIndex?: ReadonlyMap<string, readonly number[]>
  selfIndex?: ReadonlyMap<string, readonly number[]>
  ownPathIndex?: ReadonlyMap<string, readonly number[]>
  sharedPathIndex?: ReadonlyMap<string, readonly number[]>
  ownNotes?: readonly { id: number; title: string; content_md: string }[]
  loadSharedContent?: (id: number) => Promise<{
    title: string
    content_md: string
    resolved_plugins: Record<string, boolean>
  }>
  sharedBlockCount?: (id: number, blockId: string) => number | undefined
  sourceKey?: string
  currentUsername?: string
  pluginKeys?: readonly string[]
}

async function mountExtras(
  content: string,
  extras: PreviewExtras = {},
): Promise<ReturnType<typeof mount<typeof NotePreview>>> {
  const wrapper = mount(NotePreview, {
    attachTo: document.body,
    props: { content, ...extras },
  })
  await flushPromises()
  return withShadowContent(wrapper)
}

function sharedDetail(
  contentMd: string,
  plugins: Record<string, boolean> = {},
): { title: string; content_md: string; resolved_plugins: Record<string, boolean> } {
  return { title: '公开', content_md: contentMd, resolved_plugins: plugins }
}

function deferredPromise<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

describe('NotePreview 嵌入块与块引用', () => {
  it('同步渲染自己的嵌入内容、头部链接与点击跳转', async () => {
    const note = { id: 22, title: '目标', content_md: '## 被嵌入\n\n正文内容' }
    const wrapper = await mountExtras('![[目标]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [note],
      sourceKey: 'own-1',
    })
    const figure = wrapper.get('figure.note-embed')
    expect(figure.attributes('data-embed-state')).toBe('ready')
    expect(figure.attributes('data-embed-depth')).toBe('1')
    expect(figure.attributes('aria-label')).toBe('嵌入笔记：目标')
    expect(figure.get('.note-embed-badge').text()).toBe('嵌入')
    const link = figure.get('a.note-embed-title')
    expect(link.text()).toBe('目标')
    expect(link.attributes('href')).toBe('/notes?note=22')
    expect(link.attributes('data-note-id')).toBe('22')
    expect(figure.get('.note-embed-body h2').text()).toBe('被嵌入')
    expect(figure.get('.note-embed-body').text()).toContain('正文内容')

    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-note')).toEqual([[22]])
    wrapper.unmount()
  })

  it('嵌入锚点带 #N 时仅渲染第 N 个同名小节', async () => {
    const content = [
      '## 小节',
      '',
      '第一节内容',
      '',
      '## 小节',
      '',
      '第二节内容',
      '',
      '## 下一节',
      '',
      '尾部内容',
    ].join('\n')
    const wrapper = await mountExtras('![[目标#小节#2]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: content }],
    })
    const body = wrapper.get('.note-embed-body')
    expect(body.text()).toContain('第二节内容')
    expect(body.text()).not.toContain('第一节内容')
    expect(body.text()).not.toContain('尾部内容')
    const link = wrapper.get('a.note-embed-title')
    expect(link.attributes('href')).toBe('/notes?note=22&anchor=%E5%B0%8F%E8%8A%82%232')
    expect(link.attributes('data-note-anchor')).toBe('小节#2')
    wrapper.unmount()
  })

  it('嵌入块按块裁剪内容，并受小节范围限制', async () => {
    const content = [
      '# 其他',
      '',
      '开头块 ^outside',
      '',
      '## 小节',
      '',
      '小节内块 ^inside',
      '',
      '## 下一节',
      '',
      '末尾块 ^after',
    ].join('\n')
    const note = { id: 22, title: '目标', content_md: content }
    const extras = {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [note],
    }

    const blockOnly = await mountExtras('![[目标^inside]]', extras)
    expect(blockOnly.get('.note-embed-body').text()).toContain('小节内块')
    expect(blockOnly.get('.note-embed-body').text()).not.toContain('开头块')
    expect(blockOnly.get('.note-embed-body').text()).not.toContain('末尾块')
    const blockLink = blockOnly.get('a.note-embed-title')
    expect(blockLink.attributes('href')).toBe('/notes?note=22&block=inside')
    expect(blockLink.attributes('data-note-block')).toBe('inside')
    blockLink.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(blockOnly.emitted('open-note')).toEqual([[22, undefined, 'inside']])
    blockOnly.unmount()

    const scoped = await mountExtras('![[目标^inside#小节]]', extras)
    expect(scoped.get('.note-embed-body').text()).toContain('小节内块')
    expect(scoped.get('.note-embed-body').text()).not.toContain('开头块')
    expect(scoped.get('.note-embed-body').text()).not.toContain('末尾块')
    const scopedLink = scoped.get('a.note-embed-title')
    expect(scopedLink.attributes('href')).toBe(
      '/notes?note=22&anchor=%E5%B0%8F%E8%8A%82&block=inside',
    )
    expect(scopedLink.attributes('data-note-anchor')).toBe('小节')
    expect(scopedLink.attributes('data-note-block')).toBe('inside')
    scopedLink.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(scoped.emitted('open-note')).toEqual([[22, '小节', 'inside']])
    scoped.unmount()

    const outside = await mountExtras('![[目标^outside#小节]]', extras)
    expect(outside.get('.note-embed-body').text()).toContain('小节内块')
    expect(outside.get('.note-embed-body').text()).not.toContain('开头块')
    expect(outside.get('.note-embed-body').text()).not.toContain('末尾块')
    outside.unmount()
  })

  it('嵌入块从定位到的段落开始显示，不带出引用前段或分隔线', async () => {
    const content = [
      '## 小节',
      '',
      '> 引用第一段',
      '>',
      '> 引用第二段 ^quote',
      '',
      '---',
      '',
      '分隔后的段落 ^para',
      '',
      '## 下一节',
      '',
      '末尾内容',
    ].join('\n')
    const extras = {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: content }],
    }

    const quote = await mountExtras('![[目标^quote#小节]]', extras)
    expect(quote.get('.note-embed-body').text()).toContain('引用第二段')
    expect(quote.get('.note-embed-body').text()).not.toContain('引用第一段')
    quote.unmount()

    const paragraph = await mountExtras('![[目标^para#小节]]', extras)
    const body = paragraph.get('.note-embed-body')
    expect(body.text()).toBe('分隔后的段落')
    expect(body.get('p').text()).toBe('分隔后的段落')
    paragraph.unmount()
  })

  it('嵌入锚点仅渲染目标小节，找不到时回退全文', async () => {
    const content = '# 其他\n\n## 小节\n\n小节内容\n\n## 下一节\n\n不应包含'
    const note = { id: 22, title: '目标', content_md: content }
    const wrapper = await mountExtras('![[目标#小节]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [note],
    })
    const body = wrapper.get('.note-embed-body')
    expect(body.text()).toContain('小节内容')
    expect(body.text()).not.toContain('不应包含')
    const link = wrapper.get('a.note-embed-title')
    expect(link.attributes('href')).toBe('/notes?note=22&anchor=%E5%B0%8F%E8%8A%82')
    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-note')).toEqual([[22, '小节']])
    wrapper.unmount()

    const fallback = await mountExtras('![[目标#不存在]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [note],
    })
    expect(fallback.get('.note-embed-body').text()).toContain('不应包含')
    fallback.unmount()
  })

  it('嵌入缺失、歧义与目标正文缺失时降级为失效态', async () => {
    const missing = await mountExtras('![[缺失]]')
    const missingFigure = missing.get('figure.note-embed')
    expect(missingFigure.attributes('data-embed-state')).toBe('broken')
    expect(missingFigure.attributes('data-embed-reason')).toBe('missing')
    expect(missingFigure.get('.note-embed-title-broken').text()).toBe('缺失')
    expect(missingFigure.get('.note-embed-fallback').text()).toContain('未找到')
    expect(missingFigure.find('a.note-wikilink').exists()).toBe(false)
    missing.unmount()

    const ambiguous = await mountExtras('![[歧义]]', {
      noteIndex: new Map([['歧义', [3, 4]]]),
    })
    expect(ambiguous.get('figure.note-embed').attributes('data-embed-reason')).toBe('ambiguous')
    ambiguous.unmount()

    const noBody = await mountExtras('![[目标]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [],
    })
    expect(noBody.get('figure.note-embed').attributes('data-embed-state')).toBe('broken')
    noBody.unmount()
  })

  it('自嵌入与嵌套循环按路径检测并降级', async () => {
    const self = await mountExtras('![[目标]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: '自身内容' }],
      sourceKey: 'own-22',
    })
    const selfFigure = self.get('figure.note-embed')
    expect(selfFigure.attributes('data-embed-state')).toBe('cycle')
    expect(selfFigure.attributes('data-embed-reason')).toBe('self')
    expect(selfFigure.get('.note-embed-fallback').text()).toContain('自身')
    self.unmount()

    const notes = [
      { id: 1, title: '一', content_md: '![[二]]' },
      { id: 2, title: '二', content_md: '![[一]]' },
    ]
    const cycle = await mountExtras('![[二]]', {
      noteIndex: new Map([
        ['一', [1]],
        ['二', [2]],
      ]),
      ownNotes: notes,
      sourceKey: 'own-1',
    })
    expect(cycle.get('figure.note-embed').attributes('data-embed-state')).toBe('ready')
    const nested = cycle.get('.note-embed-body figure.note-embed')
    expect(nested.attributes('data-embed-state')).toBe('cycle')
    expect(nested.attributes('data-embed-reason')).toBe('cycle')
    expect(nested.get('.note-embed-fallback').text()).toContain('循环引用')
    cycle.unmount()
  })

  it('嵌套深度超过 3 时降级为链接提示', async () => {
    const notes = [
      { id: 2, title: '二', content_md: '![[三]]' },
      { id: 3, title: '三', content_md: '![[四]]' },
      { id: 4, title: '四', content_md: '![[五]]' },
      { id: 5, title: '五', content_md: '最深层' },
    ]
    const wrapper = await mountExtras('![[二]]', {
      noteIndex: new Map([
        ['二', [2]],
        ['三', [3]],
        ['四', [4]],
        ['五', [5]],
      ]),
      ownNotes: notes,
      sourceKey: 'own-1',
    })
    expect(wrapper.findAll('figure.note-embed[data-embed-state="ready"]')).toHaveLength(3)
    const deep = wrapper.get('figure.note-embed[data-embed-state="too-deep"]')
    expect(deep.attributes('data-embed-reason')).toBe('too-deep')
    expect(deep.get('.note-embed-fallback').text()).toContain('层级过深')
    wrapper.unmount()
  })

  it('公开笔记嵌入展示加载态，加载完成后按作者插件渲染', async () => {
    let resolveDetail:
      | ((value: {
          title: string
          content_md: string
          resolved_plugins: Record<string, boolean>
        }) => void)
      | undefined
    const loader = vi.fn(
      () =>
        new Promise<{
          title: string
          content_md: string
          resolved_plugins: Record<string, boolean>
        }>((resolve) => {
          resolveDetail = resolve
        }),
    )
    const wrapper = await mountExtras('![[@alice/公开]]', {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
      loadSharedContent: loader,
    })
    expect(loader).toHaveBeenCalledWith(31)
    const figure = wrapper.get('figure.note-embed')
    expect(figure.attributes('data-embed-state')).toBe('loading')
    expect(figure.attributes('aria-busy')).toBe('true')
    expect(figure.findAll('.note-embed-skeleton-line')).toHaveLength(2)
    expect(figure.text()).toContain('正在加载嵌入笔记')

    resolveDetail?.(sharedDetail('# 公开内容\n\n**粗体** $x$', { math_katex: true }))
    await flushPromises()
    expect(figure.attributes('data-embed-state')).toBe('ready')
    expect(figure.attributes('aria-busy')).toBeUndefined()
    expect(figure.get('.note-embed-origin').text()).toBe('@alice')
    const link = figure.get('a.note-embed-title')
    expect(link.attributes('href')).toBe('/notes/shared/31')
    expect(link.attributes('data-shared-note-id')).toBe('31')
    expect(figure.get('.note-embed-body h1').text()).toBe('公开内容')
    expect(figure.get('.note-embed-body strong').text()).toBe('粗体')
    expect(figure.find('.note-math-inline .katex').exists()).toBe(true)
    wrapper.unmount()
  })

  it('公开嵌入失败展示重试，重试成功后渲染；404 按失效处理', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('network', 'apiErrors.network', '嵌入失败', null))
      .mockResolvedValueOnce(sharedDetail('重试成功'))
    const wrapper = await mountExtras('![[@alice/公开]]', {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
      loadSharedContent: loader,
    })
    let figure = wrapper.get('figure.note-embed')
    expect(figure.attributes('data-embed-state')).toBe('error')
    expect(figure.get('.note-embed-fallback').text()).toContain('嵌入加载失败')
    await figure.get('.note-embed-action').trigger('click')
    await flushPromises()
    figure = wrapper.get('figure.note-embed')
    expect(figure.attributes('data-embed-state')).toBe('ready')
    expect(figure.get('.note-embed-body').text()).toContain('重试成功')
    wrapper.unmount()

    const notFoundLoader = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('not_found', 'apiErrors.notFound', '不存在', 404))
    const notFound = await mountExtras('![[@alice/公开]]', {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
      loadSharedContent: notFoundLoader,
    })
    expect(notFound.get('figure.note-embed').attributes('data-embed-state')).toBe('broken')
    notFound.unmount()

    const noLoader = await mountExtras('![[@alice/公开]]', {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
    })
    expect(noLoader.get('figure.note-embed').attributes('data-embed-state')).toBe('broken')
    noLoader.unmount()
  })

  it('内容更新后丢弃迟到的公开嵌入结果与迟到失败', async () => {
    let resolveDetail:
      | ((value: {
          title: string
          content_md: string
          resolved_plugins: Record<string, boolean>
        }) => void)
      | undefined
    const loader = vi.fn(
      () =>
        new Promise<{
          title: string
          content_md: string
          resolved_plugins: Record<string, boolean>
        }>((resolve) => {
          resolveDetail = resolve
        }),
    )
    const wrapper = await mountExtras('![[@alice/公开]]', {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
      loadSharedContent: loader,
    })
    await wrapper.setProps({ content: '## 新内容' })
    await flushPromises()
    resolveDetail?.(sharedDetail('# 迟到内容'))
    await flushPromises()
    expect(wrapper.find('figure.note-embed').exists()).toBe(false)
    expect(wrapper.get('h2').text()).toBe('新内容')
    wrapper.unmount()

    const stale = deferredPromise<{
      title: string
      content_md: string
      resolved_plugins: Record<string, boolean>
    }>()
    const rejectingLoader = vi.fn(() => stale.promise)
    const rejected = await mountExtras('![[@alice/公开]]', {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
      loadSharedContent: rejectingLoader,
    })
    await rejected.setProps({ content: '## 已更新' })
    await flushPromises()
    stale.reject(new ApiError('network', 'apiErrors.network', '迟到失败', null))
    await flushPromises()
    expect(rejected.find('figure.note-embed').exists()).toBe(false)
    expect(rejected.get('h2').text()).toBe('已更新')
    rejected.unmount()
  })

  it('嵌入笔记的 style 块使用独立作用域，互不串扰', async () => {
    const wrapper = await mountExtras('<style>h1{color:red}</style>\n\n# 顶层 ![[目标]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [
        {
          id: 22,
          title: '目标',
          content_md: '<style>h2{color:blue}</style>\n\n## 嵌入标题',
        },
      ],
      pluginKeys: [PLUGIN_KEY_HTML_STYLE],
    })
    const host = wrapper.find('[data-test="note-preview"]').element
    const shadow = host.shadowRoot
    const content = shadow?.querySelector<HTMLElement>('[data-note-preview-content]')
    const embedBody = wrapper.get('.note-embed-body').element as HTMLElement
    const rootScope = content?.dataset['noteScope'] ?? ''
    const embedScope = embedBody.dataset['noteScope'] ?? ''
    expect(rootScope).not.toBe('')
    expect(embedScope).not.toBe('')
    expect(rootScope).not.toBe(embedScope)

    const styleTexts = [...(shadow?.querySelectorAll('style[data-note-scope-style]') ?? [])].map(
      (style) => style.textContent,
    )
    expect(
      styleTexts.some(
        (text) =>
          text.includes(`[data-note-scope="${rootScope}"]`) && text.includes('h1{color:red}'),
      ),
    ).toBe(true)
    expect(
      styleTexts.some(
        (text) =>
          text.includes(`[data-note-scope="${embedScope}"]`) && text.includes('h2{color:blue}'),
      ),
    ).toBe(true)
    wrapper.unmount()
  })

  it('长嵌入内容支持展开收起，短内容不出现切换按钮', async () => {
    const lines = Array.from({ length: 13 }, (_, index) => `第${String(index)}行`).join('\n')
    const wrapper = await mountExtras('![[长]]', {
      noteIndex: new Map([['长', [22]]]),
      ownNotes: [{ id: 22, title: '长', content_md: lines }],
    })
    const figure = wrapper.get('figure.note-embed')
    expect(figure.attributes('data-embed-collapsible')).toBe('true')
    expect(figure.attributes('data-embed-expanded')).toBe('false')
    const toggle = figure.get('.note-embed-toggle')
    expect(toggle.text()).toBe('展开全文')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    expect(figure.attributes('data-embed-expanded')).toBe('true')
    expect(toggle.text()).toBe('收起')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await toggle.trigger('click')
    expect(figure.attributes('data-embed-expanded')).toBe('false')
    expect(toggle.text()).toBe('展开全文')
    wrapper.unmount()

    const short = await mountExtras('![[短]]', {
      noteIndex: new Map([['短', [23]]]),
      ownNotes: [{ id: 23, title: '短', content_md: '短内容' }],
    })
    expect(short.find('.note-embed-toggle').exists()).toBe(false)
    expect(short.get('figure.note-embed').attributes('data-embed-collapsible')).toBeUndefined()
    short.unmount()
  })

  it('块引用渲染链接并携带块参数，缺失与重复块分别降级', async () => {
    const wrapper = await mountExtras('[[目标^blk]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: '段落内容 ^blk' }],
    })
    const link = wrapper.get('a.note-wikilink.note-wikilink-block')
    expect(link.attributes('href')).toBe('/notes?note=22&block=blk')
    expect(link.attributes('data-note-block')).toBe('blk')
    expect(link.text()).toBe('目标^')
    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('open-note')).toEqual([[22, undefined, 'blk']])
    wrapper.unmount()

    const anchored = await mountExtras('[[目标^blk#小节]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: '段落内容 ^blk' }],
    })
    const anchoredLink = anchored.get('a.note-wikilink.note-wikilink-block')
    expect(anchoredLink.attributes('href')).toBe(
      '/notes?note=22&anchor=%E5%B0%8F%E8%8A%82&block=blk',
    )
    anchoredLink.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(anchored.emitted('open-note')).toEqual([[22, '小节', 'blk']])
    anchored.unmount()

    const missing = await mountExtras('[[目标^blk]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: '无标记内容' }],
    })
    expect(missing.get('span.note-wikilink-broken.note-wikilink-block').text()).toBe('目标^')
    missing.unmount()

    const duplicate = await mountExtras('[[目标^blk]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: '一 ^blk\n\n二 ^blk' }],
    })
    expect(duplicate.get('span.note-wikilink-block-ambiguous').attributes('data-note-block')).toBe(
      'blk',
    )
    duplicate.unmount()
  })

  it('歧义标题带块引用选择候选后保留块参数，公开块引用按缓存计数校验', async () => {
    const ambiguous = await mountExtras('[[重名^blk]]', {
      noteIndex: new Map([['重名', [3, 4]]]),
    })
    const link = ambiguous.get('a.note-wikilink-ambiguous.note-wikilink-block')
    link.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(ambiguous.emitted('ambiguous-title')).toEqual([['重名', [3, 4], undefined, 'blk']])
    ambiguous.unmount()

    const base = {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
    }
    const missing = await mountExtras('[[@alice/公开^blk]]', {
      ...base,
      sharedBlockCount: () => 0,
    })
    expect(
      missing.find('span.note-wikilink-remote.note-wikilink-broken.note-wikilink-block').exists(),
    ).toBe(true)
    missing.unmount()

    const duplicate = await mountExtras('[[@alice/公开^blk]]', {
      ...base,
      sharedBlockCount: () => 2,
    })
    expect(duplicate.find('span.note-wikilink-remote.note-wikilink-block-ambiguous').exists()).toBe(
      true,
    )
    duplicate.unmount()

    const unknown = await mountExtras('[[@alice/公开^blk]]', base)
    const remote = unknown.get('a.note-wikilink-remote.note-wikilink-block')
    expect(remote.attributes('href')).toBe('/notes/shared/31?block=blk')
    remote.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(unknown.emitted('open-shared-note')).toEqual([[31, undefined, 'blk']])
    unknown.unmount()

    const okCount = await mountExtras('[[@alice/公开^blk]]', {
      ...base,
      sharedBlockCount: () => 1,
    })
    expect(
      okCount.get('a.note-wikilink-remote.note-wikilink-block').attributes('data-note-block'),
    ).toBe('blk')
    okCount.unmount()

    const ownUnknown = await mountExtras('[[目标^blk]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [],
    })
    expect(ownUnknown.get('a.note-wikilink-block').attributes('data-note-block')).toBe('blk')
    ownUnknown.unmount()
  })

  it('块标记从预览正文中隐藏但保留定位节点', async () => {
    const wrapper = await mountPreview('段落内容 ^blk')
    const marker = wrapper.get('.note-block-marker')
    expect(marker.attributes('data-note-block-id')).toBe('blk')
    expect(wrapper.text()).not.toContain('^blk')
    expect(wrapper.get('p').text()).toBe('段落内容')
    wrapper.unmount()
  })
})

describe('NotePreview 边界降级', () => {
  it('静态插件占位缺少 data-source 时按空内容降级', async () => {
    const wrapper = await mountPreview('正文')
    const vm = wrapper.vm as unknown as { hydrateStaticPlugins: (root: HTMLElement) => void }
    const root = document.createElement('div')
    root.innerHTML =
      '<span data-type="math-inline"></span><div data-type="math-unclosed-block"></div><div data-note-html-inline></div>'
    vm.hydrateStaticPlugins(root)
    expect(
      root.querySelector('[data-type="math-inline"]')?.classList.contains('note-math-inline'),
    ).toBe(true)
    expect(root.querySelector('[data-type="math-unclosed-block"]')?.textContent).toBe('')
    expect(root.querySelector('[data-note-html-inline]')?.innerHTML).toBe('')
    wrapper.unmount()
  })

  it('嵌入缺少标题与标签数据时按空标题降级各失效路径', async () => {
    const wrapper = await mountExtras('正文')
    const vm = wrapper.vm as unknown as {
      hydrateEmbeds: (
        root: HTMLElement,
        state: { depth: number; path: Set<string>; pluginKeys: readonly string[] },
        revision: number,
      ) => void
      renderRevision: number
    }
    const root = document.createElement('div')
    root.innerHTML = [
      '<figure class="note-embed" data-note-embed="true" data-embed-kind="unresolved"></figure>',
      '<figure class="note-embed" data-note-embed="true" data-embed-kind="own" data-note-id="999"></figure>',
      '<figure class="note-embed" data-note-embed="true" data-embed-kind="shared" data-shared-note-id="31"></figure>',
    ].join('')
    document.body.append(root)
    vm.hydrateEmbeds(root, { depth: 1, path: new Set<string>(), pluginKeys: [] }, vm.renderRevision)
    const figures = root.querySelectorAll('figure.note-embed')
    expect(figures[0]?.getAttribute('aria-label')).toBe('嵌入笔记：')
    expect(figures[0]?.getAttribute('data-embed-reason')).toBe('missing')
    expect(figures[1]?.getAttribute('data-embed-state')).toBe('broken')
    expect(figures[2]?.getAttribute('data-embed-state')).toBe('broken')
    root.remove()
    wrapper.unmount()
  })

  it('公开嵌入缺席数据源 404 时按空标题降级为失效态', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('not_found', 'apiErrors.notFound', '不存在', 404))
    const wrapper = await mountExtras('正文', { loadSharedContent: loader })
    const vm = wrapper.vm as unknown as {
      hydrateEmbeds: (
        root: HTMLElement,
        state: { depth: number; path: Set<string>; pluginKeys: readonly string[] },
        revision: number,
      ) => void
      renderRevision: number
    }
    const root = document.createElement('div')
    root.innerHTML =
      '<figure class="note-embed" data-note-embed="true" data-embed-kind="shared" data-shared-note-id="31"></figure>'
    document.body.append(root)
    vm.hydrateEmbeds(root, { depth: 1, path: new Set<string>(), pluginKeys: [] }, vm.renderRevision)
    await flushPromises()
    expect(root.querySelector('figure.note-embed')?.getAttribute('data-embed-state')).toBe('broken')
    root.remove()
    wrapper.unmount()
  })

  it('重试与展开入口缺少所属嵌入容器或上下文时安全返回', async () => {
    const wrapper = await mountExtras('正文')
    const preview = wrapper.get('[data-test="note-preview"]').element
    const orphanRetry = document.createElement('button')
    orphanRetry.dataset['embedRetry'] = 'true'
    preview.append(orphanRetry)
    orphanRetry.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    const figure = document.createElement('figure')
    figure.className = 'note-embed'
    const unregisteredRetry = document.createElement('button')
    unregisteredRetry.dataset['embedRetry'] = 'true'
    figure.append(unregisteredRetry)
    preview.append(figure)
    unregisteredRetry.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    const orphanToggle = document.createElement('button')
    orphanToggle.dataset['embedToggle'] = 'true'
    preview.append(orphanToggle)
    orphanToggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(figure.getAttribute('data-embed-expanded')).toBeNull()
    wrapper.unmount()
  })

  it('内容更新后丢弃迟到的 Mermaid 失败结果', async () => {
    let rejectRender: ((reason?: unknown) => void) | undefined
    mermaidMocks.render.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRender = reject
      }),
    )
    const wrapper = await mountPreview('```mermaid\ngraph LR\n  A-->B\n```', [PLUGIN_KEY_MERMAID])
    await wrapper.setProps({ content: '## 新内容' })
    await flushPromises()
    rejectRender?.(new Error('迟到失败'))
    await flushPromises()
    expect(wrapper.get('h2').text()).toBe('新内容')
    wrapper.unmount()
  })

  it('嵌入正文中的 Mermaid 图表按外层插件配置渲染', async () => {
    const wrapper = await mountExtras('![[目标]]', {
      noteIndex: new Map([['目标', [22]]]),
      ownNotes: [{ id: 22, title: '目标', content_md: '```mermaid\ngraph LR\n  A-->B\n```' }],
      pluginKeys: [PLUGIN_KEY_MERMAID],
    })
    expect(wrapper.get('.note-embed-body .note-mermaid').attributes('data-status')).toBe('ready')
    wrapper.unmount()
  })

  it('公开嵌入带锚点时链接用问号拼接参数', async () => {
    const loader = vi.fn().mockResolvedValue(sharedDetail('## 小节\n\n内容'))
    const wrapper = await mountExtras('![[@alice/公开#小节]]', {
      sharedIndex: new Map([['alice\u0000公开', [31]]]),
      currentUsername: 'bob',
      loadSharedContent: loader,
    })
    await flushPromises()
    expect(wrapper.get('a.note-embed-title').attributes('href')).toBe(
      '/notes/shared/31?anchor=%E5%B0%8F%E8%8A%82',
    )
    wrapper.unmount()
  })

  it('预览根未挂载时触发重渲染安全返回', async () => {
    const wrapper = await mountExtras('正文')
    const vm = wrapper.vm as unknown as { updatePreview: () => void }
    wrapper.unmount()
    expect(() => {
      vm.updatePreview()
    }).not.toThrow()
  })
})
