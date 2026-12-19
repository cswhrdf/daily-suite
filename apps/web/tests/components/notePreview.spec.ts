// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import NotePreview from '@/components/notes/NotePreview.vue'
import {
  PLUGIN_KEY_HTML_STYLE,
  PLUGIN_KEY_MATH,
  PLUGIN_KEY_MERMAID,
} from '@/components/notes/extensions'

const mermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn<(config: { securityLevel: 'strict'; startOnLoad: false }) => void>(),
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
  return wrapper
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
      securityLevel: 'strict',
      startOnLoad: false,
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

  it('图表失败仅显示文本错误，非 Error 异常使用本地化回退', async () => {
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

    const previews = wrapper.findAll('.note-mermaid-preview')
    expect(previews.map((preview) => preview.text())).toEqual([
      'Mermaid 语法错误',
      '图表渲染失败。',
    ])
    expect(wrapper.find('.note-mermaid-preview svg').exists()).toBe(false)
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
