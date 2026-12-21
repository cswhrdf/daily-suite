import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

import { usePreviewNavigation, type PreviewNavigation } from '@/composables/usePreviewNavigation'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('composables/usePreviewNavigation')
  void allure.layer('unit')
  void allure.severity('normal')
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function mountNavigation(): { navigation: PreviewNavigation; unmount: () => void } {
  let navigation!: PreviewNavigation
  const wrapper = mount(
    defineComponent({
      setup() {
        navigation = usePreviewNavigation()
        return () => null
      },
    }),
  )
  return {
    navigation,
    unmount: () => {
      wrapper.unmount()
    },
  }
}

function link(text: string, blockId: string): HTMLElement {
  const root = document.createElement('div')
  const paragraph = document.createElement('p')
  const marker = document.createElement('span')
  marker.className = 'note-block-marker'
  marker.dataset['noteBlockId'] = blockId
  paragraph.append(text, marker)
  root.append(paragraph)
  return root
}

describe('usePreviewNavigation', () => {
  it('滚动到匹配标题并返回是否命中', () => {
    const { navigation } = mountNavigation()
    const preview = document.createElement('div')
    const heading = document.createElement('h2')
    heading.textContent = '小节'
    preview.append(heading)
    const scrollIntoView = vi.fn()
    Object.defineProperty(heading, 'scrollIntoView', { value: scrollIntoView })

    expect(navigation.scrollToAnchor(preview, '小节')).toBe(true)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    expect(navigation.scrollToAnchor(preview, '不存在')).toBe(false)
  })

  it('同名小节按 #N 定位并忽略嵌入卡片内的标题', () => {
    const { navigation } = mountNavigation()
    const preview = document.createElement('div')
    const first = document.createElement('h2')
    first.textContent = '小节'
    const embed = document.createElement('div')
    embed.dataset['noteEmbed'] = 'true'
    const embedded = document.createElement('h2')
    embedded.textContent = '小节'
    embed.append(embedded)
    const second = document.createElement('h2')
    second.textContent = '小节'
    preview.append(first, embed, second)
    const scrollFirst = vi.fn()
    const scrollEmbedded = vi.fn()
    const scrollSecond = vi.fn()
    Object.defineProperty(first, 'scrollIntoView', { value: scrollFirst })
    Object.defineProperty(embedded, 'scrollIntoView', { value: scrollEmbedded })
    Object.defineProperty(second, 'scrollIntoView', { value: scrollSecond })

    expect(navigation.scrollToAnchor(preview, '小节')).toBe(true)
    expect(scrollFirst).toHaveBeenCalledWith({ block: 'start' })
    expect(navigation.scrollToAnchor(preview, '小节#1')).toBe(true)
    expect(scrollFirst).toHaveBeenCalledTimes(2)
    expect(navigation.scrollToAnchor(preview, '小节#2')).toBe(true)
    expect(scrollSecond).toHaveBeenCalledWith({ block: 'start' })
    expect(scrollEmbedded).not.toHaveBeenCalled()
    expect(navigation.scrollToAnchor(preview, '小节#3')).toBe(false)
    expect(navigation.scrollToAnchor(preview, '   ')).toBe(false)
  })

  it('存在字面量标题时优先于 #N 序号', () => {
    const { navigation } = mountNavigation()
    const preview = document.createElement('div')
    const first = document.createElement('h2')
    first.textContent = '小节'
    const literal = document.createElement('h2')
    literal.textContent = '小节#2'
    const second = document.createElement('h2')
    second.textContent = '小节'
    preview.append(first, literal, second)
    const scrollLiteral = vi.fn()
    const scrollSecond = vi.fn()
    Object.defineProperty(literal, 'scrollIntoView', { value: scrollLiteral })
    Object.defineProperty(second, 'scrollIntoView', { value: scrollSecond })

    expect(navigation.scrollToAnchor(preview, '小节#2')).toBe(true)
    expect(scrollLiteral).toHaveBeenCalledWith({ block: 'start' })
    expect(scrollSecond).not.toHaveBeenCalled()
  })

  it('定位块、聚焦高亮并在默认时长后移除', () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
    } as MediaQueryList)
    const { navigation } = mountNavigation()
    const preview = link('正文', 'blk')
    const paragraph = preview.querySelector('p') as HTMLElement
    const scrollIntoView = vi.fn()
    Object.defineProperty(paragraph, 'scrollIntoView', { value: scrollIntoView })

    expect(navigation.scrollToBlock(preview, 'blk')).toBe(true)
    expect(paragraph.classList.contains('note-block-highlight')).toBe(true)
    expect(paragraph.getAttribute('tabindex')).toBe('-1')
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })

    navigation.scrollToBlock(preview, 'blk')
    vi.advanceTimersByTime(2400)
    expect(paragraph.classList.contains('note-block-highlight')).toBe(false)
    expect(navigation.scrollToBlock(preview, 'missing')).toBe(false)
  })

  it('减少动效时使用自动滚动与较短时长', () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
    } as MediaQueryList)
    const { navigation } = mountNavigation()
    const preview = link('正文', 'blk')
    const paragraph = preview.querySelector('p') as HTMLElement
    const scrollIntoView = vi.fn()
    Object.defineProperty(paragraph, 'scrollIntoView', { value: scrollIntoView })

    expect(navigation.scrollToBlock(preview, 'blk')).toBe(true)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' })
    vi.advanceTimersByTime(1800)
    expect(paragraph.classList.contains('note-block-highlight')).toBe(false)
  })

  it('宿主挂载 Shadow DOM 时穿透影子树定位内容', () => {
    const { navigation } = mountNavigation()
    const host = document.createElement('div')
    const shadow = host.attachShadow({ mode: 'open' })
    const content = document.createElement('div')
    content.dataset['notePreviewContent'] = ''
    const heading = document.createElement('h2')
    heading.textContent = '小节'
    content.append(heading)
    shadow.append(content)
    const scrollIntoView = vi.fn()
    Object.defineProperty(heading, 'scrollIntoView', { value: scrollIntoView })

    expect(navigation.scrollToAnchor(host, '小节')).toBe(true)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
  })

  it('影子树缺少内容容器时回退到宿主自身查询', () => {
    const { navigation } = mountNavigation()
    const host = document.createElement('div')
    const heading = document.createElement('h2')
    heading.textContent = '小节'
    host.append(heading)
    host.attachShadow({ mode: 'open' })
    const scrollIntoView = vi.fn()
    Object.defineProperty(heading, 'scrollIntoView', { value: scrollIntoView })

    expect(navigation.scrollToAnchor(host, '小节')).toBe(true)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
  })

  it('传入播报文案时写入 aria-live 区域，缺少区域或未传文案时静默跳过', () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList)
    const { navigation } = mountNavigation()
    const preview = link('正文', 'blk')
    const paragraph = preview.querySelector('p') as HTMLElement
    Object.defineProperty(paragraph, 'scrollIntoView', { value: vi.fn() })

    expect(navigation.scrollToBlock(preview, 'blk', '已定位到块')).toBe(true)
    expect(preview.querySelector('[data-test="note-block-announce"]')).toBeNull()

    const region = document.createElement('span')
    region.dataset['test'] = 'note-block-announce'
    preview.append(region)
    expect(navigation.scrollToBlock(preview, 'blk', '已定位到块')).toBe(true)
    expect(region.textContent).toBe('已定位到块')

    region.textContent = '旧内容'
    expect(navigation.scrollToBlock(preview, 'missing', '已定位到块')).toBe(false)
    expect(region.textContent).toBe('旧内容')

    expect(navigation.scrollToBlock(preview, 'blk')).toBe(true)
    expect(region.textContent).toBe('旧内容')
  })
})
