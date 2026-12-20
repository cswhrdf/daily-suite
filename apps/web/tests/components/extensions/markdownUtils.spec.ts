import { beforeEach, describe, expect, it } from 'vitest'

import { escapeHtml, lineNumber } from '@/components/notes/extensions/markdownUtils'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/extensions/markdownUtils')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('markdownUtils', () => {
  it('读取行定位数组并在越界时回退默认值', () => {
    expect(lineNumber([10, 20], 1, 0)).toBe(20)
    expect(lineNumber([10], 5, 7)).toBe(7)
    expect(lineNumber([], 0, 3)).toBe(3)
  })

  it('转义 HTML 特殊字符', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;')
  })
})
