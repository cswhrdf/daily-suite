import { beforeEach, describe, expect, it } from 'vitest'

import {
  countBlockId,
  extractBlockContent,
  extractBlockContents,
  extractBlockEntries,
  extractBlockIds,
  findBlockMarker,
  resolveBlockContainer,
  stripTrailingBlockMarker,
  trailingBlockMarker,
} from '@/utils/noteBlocks'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/noteBlocks')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('块标记识别与剥离', () => {
  it('识别行尾或行首的合法块标记', () => {
    expect(trailingBlockMarker('段落 ^blk')).toEqual({ id: 'blk', index: 3 })
    expect(trailingBlockMarker('^only')).toEqual({ id: 'only', index: 0 })
    expect(trailingBlockMarker('text ^id   ')).toEqual({ id: 'id', index: 5 })
    expect(trailingBlockMarker('text\t^tab_1')).toEqual({ id: 'tab_1', index: 5 })
  })

  it('拒绝无空格、转义、空 ID 与非法字符', () => {
    expect(trailingBlockMarker('')).toBeNull()
    expect(trailingBlockMarker('没有标记')).toBeNull()
    expect(trailingBlockMarker('x^id')).toBeNull()
    expect(trailingBlockMarker('x \\^id')).toBeNull()
    expect(trailingBlockMarker('x ^')).toBeNull()
    expect(trailingBlockMarker('x ^含空格')).toBeNull()
  })

  it('剥离段落/列表末尾标记并保留前面的内容', () => {
    expect(stripTrailingBlockMarker('段落内容 ^blk', { allowEmptyPrefix: false })).toEqual({
      id: 'blk',
      text: '段落内容',
    })
    expect(
      stripTrailingBlockMarker('第一行\n第二行 ^blk\n\n', { allowEmptyPrefix: false }),
    ).toEqual({ id: 'blk', text: '第一行\n第二行' })
    expect(stripTrailingBlockMarker('段落内容', { allowEmptyPrefix: false })).toBeNull()
    expect(stripTrailingBlockMarker('', { allowEmptyPrefix: false })).toBeNull()
    expect(stripTrailingBlockMarker('^blk', { allowEmptyPrefix: false })).toBeNull()
  })

  it('允许代码块把标记放在最后一行', () => {
    expect(stripTrailingBlockMarker('^blk', { allowEmptyPrefix: true })).toEqual({
      id: 'blk',
      text: '',
    })
    expect(stripTrailingBlockMarker('print(1)\n^code\n', { allowEmptyPrefix: true })).toEqual({
      id: 'code',
      text: 'print(1)',
    })
  })
})

describe('从 Markdown 提取块 ID', () => {
  it('提取段落、列表、标题与围栏代码块中的标记', () => {
    const content = [
      '段落内容 ^para',
      '',
      '- 列表项 ^item',
      '',
      '## 标题 ^head',
      '',
      '```ts',
      'const x = 1',
      '^code',
      '```',
      '',
      '末尾 ^after',
      '^solo',
    ].join('\n')
    expect(extractBlockIds(content)).toEqual(['para', 'item', 'head', 'code', 'after'])
    expect(countBlockId(content, 'para')).toBe(1)
    expect(countBlockId(content, 'missing')).toBe(0)
  })

  it('代码块支持同行末尾标记并忽略未闭合/不匹配围栏', () => {
    expect(extractBlockIds('```\ncode ^inline-code\n```')).toEqual(['inline-code'])
    expect(extractBlockIds('~~~\nconst x = 1\n^tilde\n~~~')).toEqual(['tilde'])
    expect(extractBlockIds('```\n^unclosed')).toEqual(['unclosed'])
    expect(extractBlockIds('```\nno marker here')).toEqual([])
    expect(extractBlockIds('~~~\n^t\n```\n~~~')).toEqual([])
    expect(extractBlockIds('````\ncode\n```\n^short')).toEqual(['short'])
    expect(extractBlockIds('普通文本')).toEqual([])
  })

  it('提取块条目并附带单行摘要，摘要截断到 60 字符', () => {
    const longLine = `长内容 ${'甲'.repeat(80)}`
    const content = [
      '段落内容 ^para',
      '',
      '- 列表项 ^item',
      '',
      '```ts',
      'const a = 1',
      'const answer = longName',
      '^code',
      '```',
      '',
      `${longLine} ^long`,
    ].join('\n')
    expect(extractBlockEntries(content)).toEqual([
      { id: 'para', text: '段落内容' },
      { id: 'item', text: '- 列表项' },
      { id: 'code', text: 'const answer = longName' },
      { id: 'long', text: longLine.replace(/\s+/g, ' ').slice(0, 60) },
    ])
    expect(extractBlockEntries('```\n^only')).toEqual([{ id: 'only', text: '' }])
    expect(extractBlockIds('```\nconst x = 1\n```')).toEqual([])
    expect(extractBlockContents('```\n^only\n```')).toEqual([{ id: 'only', content: '```\n```' }])
  })

  it('提取块的原始 Markdown 片段，供按块嵌入使用', () => {
    const content = [
      '# 标题 ^head',
      '',
      '第一行',
      '第二行 ^para',
      '',
      '- 列表项 ^item',
      '',
      '> 引用一',
      '> 引用二 ^quote',
      '',
      '```ts',
      'const a = 1',
      '^code',
      '```',
    ].join('\n')
    expect(extractBlockContents(content)).toEqual([
      { id: 'head', content: '# 标题' },
      { id: 'para', content: '第一行\n第二行' },
      { id: 'item', content: '- 列表项' },
      { id: 'quote', content: '> 引用一\n> 引用二' },
      { id: 'code', content: '```ts\nconst a = 1\n```' },
    ])
    expect(extractBlockContent(content, 'para')).toBe('第一行\n第二行')
    expect(extractBlockContent(content, 'code')).toBe('```ts\nconst a = 1\n```')
    expect(extractBlockContent(content, 'missing')).toBeNull()
    expect(extractBlockContents('```\ncode ^unclosed')).toEqual([
      { id: 'unclosed', content: '```\ncode' },
    ])
    expect(extractBlockContent('同一块 ^dup\n\n另一块 ^dup', 'dup')).toBeNull()
  })

  it('块内容从标记所在段落起截取，不带出引用前段、分隔线或表格表头', () => {
    const content = [
      '---',
      '分隔线后的段落 ^afterHr',
      '',
      '> 引用第一段',
      '>',
      '> 引用第二段 ^quote2',
      '',
      '| A | B |',
      '| - | - |',
      '| 1 | 2 ^cell |',
    ].join('\n')
    expect(extractBlockContent(content, 'afterHr')).toBe('分隔线后的段落')
    expect(extractBlockContent(content, 'quote2')).toBe('> 引用第二段')
    expect(extractBlockContent(content, 'cell')).toBe('2')
  })
})

describe('预览块定位', () => {
  it('按块 ID 查找标记并解析所在块容器', () => {
    const root = document.createElement('div')
    const paragraph = document.createElement('p')
    const marker = document.createElement('span')
    marker.className = 'note-block-marker'
    marker.dataset['noteBlockId'] = 'blk'
    paragraph.append('正文', marker)
    const pre = document.createElement('pre')
    const codeMarker = document.createElement('span')
    codeMarker.className = 'note-block-marker'
    codeMarker.dataset['noteBlockId'] = 'code'
    root.append(paragraph, pre, codeMarker)

    expect(findBlockMarker(root, 'blk')).toBe(marker)
    expect(findBlockMarker(root, 'missing')).toBeNull()
    expect(findBlockMarker(root, 'code')).toBe(codeMarker)
    expect(resolveBlockContainer(marker)).toBe(paragraph)
    expect(resolveBlockContainer(codeMarker)).toBe(pre)

    const loose = document.createElement('span')
    root.append(loose)
    expect(resolveBlockContainer(loose)).toBe(root)

    const detached = document.createElement('span')
    expect(resolveBlockContainer(detached)).toBe(detached)
  })
})
