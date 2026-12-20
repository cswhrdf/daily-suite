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
})
