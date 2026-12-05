// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import {
  HtmlStyleExtension,
  MathExtension,
  MermaidExtension,
  PLUGIN_KEY_HTML_STYLE,
  PLUGIN_KEY_MATH,
  PLUGIN_KEY_MERMAID,
  resolveExtensions,
} from '@/components/notes/extensions'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('笔记扩展注册表', () => {
  it('插件 key 与后端注册表语义一致，未知 key 不会产生扩展', () => {
    expect(PLUGIN_KEY_MATH).toBe('math_katex')
    expect(PLUGIN_KEY_MERMAID).toBe('mermaid')
    expect(PLUGIN_KEY_HTML_STYLE).toBe('html_style')
    expect(resolveExtensions(new Set())).toEqual([])
    expect(resolveExtensions(new Set(['unknown']))).toEqual([])
  })

  it('按固定顺序返回已启用扩展，并支持只启用单项', () => {
    expect(
      resolveExtensions(new Set([PLUGIN_KEY_HTML_STYLE, PLUGIN_KEY_MATH, PLUGIN_KEY_MERMAID])),
    ).toEqual([MathExtension, MermaidExtension, HtmlStyleExtension])
    expect(resolveExtensions(new Set([PLUGIN_KEY_MERMAID]))).toEqual([MermaidExtension])
  })
})
