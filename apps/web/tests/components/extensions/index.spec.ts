import { beforeEach, describe, expect, it } from 'vitest'

import {
  PLUGIN_KEY_HTML_STYLE,
  PLUGIN_KEY_MATH,
  PLUGIN_KEY_MERMAID,
} from '@/components/notes/extensions'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('笔记插件键', () => {
  it('与后端注册表语义保持一致', () => {
    expect(PLUGIN_KEY_MATH).toBe('math_katex')
    expect(PLUGIN_KEY_MERMAID).toBe('mermaid')
    expect(PLUGIN_KEY_HTML_STYLE).toBe('html_style')
  })
})
