import { beforeEach, describe, expect, it } from 'vitest'

import { buildTocHeadings } from '@/utils/noteToc'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/noteToc')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('buildTocHeadings', () => {
  it('按标题行号生成目录项，同名标题追加 #N 锚点', () => {
    const content = ['# 总览', '', '## 小节', '## 小节', '### 子节'].join('\n')
    expect(buildTocHeadings(content)).toEqual([
      { key: 'heading-1', level: 1, text: '总览', line: 1, anchor: '总览' },
      { key: 'heading-3', level: 2, text: '小节', line: 3, anchor: '小节' },
      { key: 'heading-4', level: 2, text: '小节', line: 4, anchor: '小节#2' },
      { key: 'heading-5', level: 3, text: '子节', line: 5, anchor: '子节' },
    ])
  })

  it('无标题时返回空目录', () => {
    expect(buildTocHeadings('正文')).toEqual([])
  })
})
