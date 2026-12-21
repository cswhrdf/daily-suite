import { beforeEach, describe, expect, it } from 'vitest'

import {
  buildOwnPathIndex,
  buildSharedFolderPathIndex,
  buildSharedFolderPathMap,
  extractMarkdownHeadings,
  extractMarkdownHeadingLines,
  extractMarkdownSection,
  extractMarkdownSections,
  folderPathOf,
  ownPathIndexKey,
  parseSectionAnchor,
  resolveOwnTarget,
  resolveSharedTarget,
  sharedPathIndexKey,
} from '@/utils/noteResolution'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/noteResolution')
  void allure.layer('unit')
  void allure.severity('normal')
})

const folders = [
  { id: 1, name: '项目', parent_id: null },
  { id: 2, name: '子目录', parent_id: 1 },
]

describe('路径索引构建', () => {
  it('按文件夹链与标题构建自己的路径索引并跳过根目录/缺失/环', () => {
    const index = buildOwnPathIndex(
      [
        { id: 10, title: '标题', folder_id: 1 },
        { id: 11, title: '标题', folder_id: 1 },
        { id: 12, title: '深层', folder_id: 2 },
        { id: 13, title: '根笔记', folder_id: null },
        { id: 14, title: '缺失', folder_id: 99 },
      ],
      [...folders, { id: 3, name: '左', parent_id: 4 }, { id: 4, name: '右', parent_id: 3 }],
    )
    expect(index.get(ownPathIndexKey(['项目'], '标题'))).toEqual([10, 11])
    expect(index.get(ownPathIndexKey(['项目', '子目录'], '深层'))).toEqual([12])
    expect(index.has(ownPathIndexKey([], '根笔记'))).toBe(false)
    expect([...index.keys()]).toHaveLength(2)

    const cyclic = buildOwnPathIndex(
      [{ id: 15, title: '环', folder_id: 3 }],
      [
        { id: 3, name: '左', parent_id: 4 },
        { id: 4, name: '右', parent_id: 3 },
      ],
    )
    expect(cyclic.size).toBe(0)
  })

  it('构建公开路径索引并跳过 null 与空路径', () => {
    const index = buildSharedFolderPathIndex([
      { id: 1, title: 'A', username: 'alice', folder_path: ['目录'] },
      { id: 2, title: 'A', username: 'alice', folder_path: ['目录'] },
      { id: 3, title: 'B', username: 'alice', folder_path: null },
      { id: 4, title: 'C', username: 'alice', folder_path: [] },
    ])
    expect(index.get(sharedPathIndexKey('alice', ['目录'], 'A'))).toEqual([1, 2])
    expect(index.size).toBe(1)
  })

  it('构建公开笔记主键到路径映射并跳过 null 与空路径', () => {
    const paths = buildSharedFolderPathMap([
      { id: 1, title: 'A', username: 'alice', folder_path: [' 目录 ', '子'] },
      { id: 2, title: 'B', username: 'alice', folder_path: null },
      { id: 3, title: 'C', username: 'alice', folder_path: [] },
    ])
    expect([...paths.entries()]).toEqual([[1, '目录/子']])
  })

  it('按文件夹主键回溯路径字符串并处理根目录、缺失与异常环', () => {
    expect(folderPathOf(null, folders)).toBe('')
    expect(folderPathOf(1, folders)).toBe('项目')
    expect(folderPathOf(2, folders)).toBe('项目/子目录')
    expect(folderPathOf(99, folders)).toBe('')
    expect(
      folderPathOf(2, [
        ...folders,
        { id: 3, name: '环', parent_id: 4 },
        { id: 4, name: '环2', parent_id: 3 },
      ]),
    ).toBe('项目/子目录')
    expect(
      folderPathOf(3, [
        ...folders,
        { id: 3, name: '环', parent_id: 4 },
        { id: 4, name: '环2', parent_id: 3 },
      ]),
    ).toBe('')
  })
})

describe('路径优先回退解析', () => {
  it('自己的完整标题优先，否则按文件夹路径逐层尝试并去重', () => {
    const titleIndex = new Map<string, readonly number[]>([['项目/标题', [99]]])
    const pathIndex = new Map<string, readonly number[]>([
      [ownPathIndexKey(['项目'], '标题'), [1]],
      [ownPathIndexKey(['项目', '子目录'], '标题'), [2]],
      [ownPathIndexKey(['项目'], '子目录/标题'), [3]],
    ])

    expect(resolveOwnTarget('项目/标题', titleIndex, pathIndex)).toEqual([99])
    expect(resolveOwnTarget('项目/标题', new Map(), pathIndex)).toEqual([1])
    expect(resolveOwnTarget('项目/子目录/标题', new Map(), pathIndex)).toEqual([3, 2])
    expect(resolveOwnTarget('  项目/  标题  ', new Map(), pathIndex)).toEqual([1])
    expect(resolveOwnTarget('普通标题', new Map(), pathIndex)).toEqual([])
    expect(resolveOwnTarget('   ', titleIndex, pathIndex)).toEqual([])
    expect(resolveOwnTarget('项目//标题', new Map(), pathIndex)).toEqual([])
  })

  it('跨用户完整标题优先，否则按用户名与文件夹路径解析', () => {
    const sharedIndex = new Map<string, readonly number[]>([['alice\u0000目录/标题', [8]]])
    const pathIndex = new Map<string, readonly number[]>([
      [sharedPathIndexKey('alice', ['目录'], '标题'), [7]],
      [sharedPathIndexKey('bob', ['目录'], '标题'), [9]],
    ])

    expect(resolveSharedTarget('alice', '目录/标题', sharedIndex, pathIndex)).toEqual([8])
    expect(resolveSharedTarget('bob', '目录/标题', sharedIndex, pathIndex)).toEqual([9])
    expect(resolveSharedTarget('', '   ', sharedIndex, pathIndex)).toEqual([])
    expect(resolveSharedTarget('alice', '无路径', sharedIndex, pathIndex)).toEqual([])
  })
})

describe('Markdown 标题提取', () => {
  it('提取 ATX 标题，跳过围栏代码块、空标题与尾随井号', () => {
    const content = [
      '# 总览',
      '',
      '```md',
      '## 代码里的标题',
      '```',
      '',
      '## 小节 ##',
      '###### ',
      '### 子节 ###  ',
      '正文 ## 不是标题',
      '~~~',
      '# 另一个代码块',
      '~~~',
    ].join('\n')
    expect(extractMarkdownHeadings(content)).toEqual([
      { level: 1, text: '总览' },
      { level: 2, text: '小节' },
      { level: 3, text: '子节' },
    ])
    expect(extractMarkdownHeadings('')).toEqual([])
    expect(extractMarkdownHeadingLines(content)).toEqual([
      { level: 1, text: '总览', line: 1 },
      { level: 2, text: '小节', line: 7 },
      { level: 3, text: '子节', line: 9 },
    ])
    expect(extractMarkdownHeadingLines('')).toEqual([])
  })
})

describe('嵌入锚点小节提取', () => {
  it('提取目标标题到下一个同级或更高级标题之间的内容', () => {
    const content = [
      '# 总览',
      '',
      '## 小节',
      '',
      '小节内容',
      '',
      '### 子节',
      '',
      '子节内容',
      '',
      '## 下一节',
      '',
      '不应包含',
    ].join('\n')
    expect(extractMarkdownSection(content, '小节')).toBe(
      '## 小节\n\n小节内容\n\n### 子节\n\n子节内容',
    )
    expect(extractMarkdownSection(content, '总览')).toBe(content)
    expect(extractMarkdownSection(content, '不存在')).toBeNull()
    expect(extractMarkdownSection(content, '  ')).toBeNull()
    expect(extractMarkdownSection('正文\n无标题', '小节')).toBeNull()
    expect(extractMarkdownSection('## 小节 ##\r\n\r\n内容', '小节')).toBe('## 小节 ##\n\n内容')
  })

  it('解析锚点基名与正整数序号，非法序号按普通文本处理', () => {
    expect(parseSectionAnchor('  小节  ')).toEqual({ text: '小节', ordinal: null })
    expect(parseSectionAnchor('小节#2')).toEqual({ text: '小节', ordinal: 2 })
    expect(parseSectionAnchor(' 小节 #2 ')).toEqual({ text: '小节', ordinal: 2 })
    expect(parseSectionAnchor('小节 # 2')).toEqual({ text: '小节 # 2', ordinal: null })
    expect(parseSectionAnchor('一级#二级')).toEqual({ text: '一级#二级', ordinal: null })
    expect(parseSectionAnchor('小节#0')).toEqual({ text: '小节#0', ordinal: null })
    expect(parseSectionAnchor('#2')).toEqual({ text: '#2', ordinal: null })
    expect(parseSectionAnchor('小节#')).toEqual({ text: '小节#', ordinal: null })
    expect(parseSectionAnchor('   ')).toBeNull()
  })

  it('按出现顺序提取同名小节并跳过代码块内标题', () => {
    const content = [
      '# 总览',
      '',
      '## 小节',
      '',
      '第一节',
      '',
      '```md',
      '## 小节',
      '```',
      '',
      '### 子节',
      '',
      '子节内容',
      '',
      '## 小节',
      '',
      '第二节',
      '',
      '## 下一节',
    ].join('\n')
    expect(extractMarkdownSections(content, '小节')).toEqual([
      '## 小节\n\n第一节\n\n```md\n## 小节\n```\n\n### 子节\n\n子节内容',
      '## 小节\n\n第二节',
    ])
    expect(extractMarkdownSections(content, '总览')).toEqual([content])
    expect(extractMarkdownSections(content, '不存在')).toEqual([])
    expect(extractMarkdownSections(content, '  ')).toEqual([])
  })

  it('完整文本优先，未命中再按 #N 取第 N 个同名小节', () => {
    const content = ['## 小节', '', '第一节', '', '## 小节', '', '第二节', '', '## 下一节'].join(
      '\n',
    )
    expect(extractMarkdownSection(content, '小节')).toBe('## 小节\n\n第一节')
    expect(extractMarkdownSection(content, '小节#1')).toBe('## 小节\n\n第一节')
    expect(extractMarkdownSection(content, '小节#2')).toBe('## 小节\n\n第二节')
    expect(extractMarkdownSection(content, '小节#3')).toBeNull()
    expect(extractMarkdownSection(content, ' 小节 #2 ')).toBe('## 小节\n\n第二节')
    expect(extractMarkdownSection(content, '  ')).toBeNull()
  })

  it('存在字面量同名标题时优先完整文本匹配', () => {
    const content = ['## 小节', '', '第一节', '', '## 小节#2', '', '字面量'].join('\n')
    expect(extractMarkdownSection(content, '小节#2')).toBe('## 小节#2\n\n字面量')
  })
})
