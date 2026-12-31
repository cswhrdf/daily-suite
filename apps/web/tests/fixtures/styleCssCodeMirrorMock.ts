import { vi } from 'vitest'

import type {
  StyleCssCodeMirrorOptions,
  StyleCssCodeMirrorView,
} from '@/components/notes/cssCodeMirror'

export const styleCssCodeMirrorMockState: {
  content: string
  options: StyleCssCodeMirrorOptions | null
  view: StyleCssCodeMirrorView | null
} = {
  content: '',
  options: null,
  view: null,
}

export function createMockStyleCssCodeMirror(
  options: StyleCssCodeMirrorOptions,
): StyleCssCodeMirrorView {
  styleCssCodeMirrorMockState.options = options
  styleCssCodeMirrorMockState.content = options.content
  const view: StyleCssCodeMirrorView = {
    destroy: vi.fn(),
    focus: vi.fn(),
    getContent: vi.fn(() => styleCssCodeMirrorMockState.content),
    resetContent: vi.fn((nextContent: string) => {
      styleCssCodeMirrorMockState.content = nextContent
      // 真实实现通过 setState 重置，这里故意触发 onChange 以验证组件防回环。
      options.onChange(nextContent)
    }),
    runHistory: vi.fn(),
    setAriaLabel: vi.fn(),
    setDisabled: vi.fn(),
  }
  styleCssCodeMirrorMockState.view = view
  return view
}

export function resetStyleCssCodeMirrorMock(): void {
  styleCssCodeMirrorMockState.content = ''
  styleCssCodeMirrorMockState.options = null
  styleCssCodeMirrorMockState.view = null
}
