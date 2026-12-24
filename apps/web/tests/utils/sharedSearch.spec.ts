import { beforeEach, describe, expect, it } from 'vitest'

import { parseSharedSearch } from '@/utils/sharedSearch'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/sharedSearch')
  void allure.layer('unit')
  void allure.severity('critical')
})

describe('parseSharedSearch', () => {
  it('空输入与纯空白回到无条件（树模式）', () => {
    expect(parseSharedSearch('')).toEqual({
      conditions: { author: '', title: '', search: '' },
      warnings: [],
      hasConditions: false,
    })
    expect(parseSharedSearch('   \t ')).toEqual({
      conditions: { author: '', title: '', search: '' },
      warnings: [],
      hasConditions: false,
    })
  })

  it('解析 @作者、#标题与裸词并支持组合', () => {
    expect(parseSharedSearch('@alice')).toEqual({
      conditions: { author: 'alice', title: '', search: '' },
      warnings: [],
      hasConditions: true,
    })
    expect(parseSharedSearch('#周报')).toEqual({
      conditions: { author: '', title: '周报', search: '' },
      warnings: [],
      hasConditions: true,
    })
    expect(parseSharedSearch('分布式')).toEqual({
      conditions: { author: '', title: '', search: '分布式' },
      warnings: [],
      hasConditions: true,
    })
    expect(parseSharedSearch('  分布式   共识 ')).toEqual({
      conditions: { author: '', title: '', search: '分布式 共识' },
      warnings: [],
      hasConditions: true,
    })
    expect(parseSharedSearch('@alice #周报 分布式')).toEqual({
      conditions: { author: 'alice', title: '周报', search: '分布式' },
      warnings: [],
      hasConditions: true,
    })
  })

  it('支持英文与中文引号短语', () => {
    expect(parseSharedSearch('#"2024 年度总结"').conditions.title).toBe('2024 年度总结')
    expect(parseSharedSearch('#“2024 年度总结”').conditions.title).toBe('2024 年度总结')
    expect(parseSharedSearch('@"alice bob"').conditions.author).toBe('alice bob')
    expect(parseSharedSearch('"hello world"').conditions.search).toBe('hello world')
    expect(parseSharedSearch('"" 关键词').conditions.search).toBe('关键词')
  })

  it('支持转义与只剥离前导一个符号', () => {
    expect(parseSharedSearch('@@bob').conditions.author).toBe('@bob')
    expect(parseSharedSearch('##周报').conditions.title).toBe('#周报')
    expect(parseSharedSearch('a#b a@b').conditions.search).toBe('a#b a@b')
    expect(parseSharedSearch('\\@alice \\#周报').conditions.search).toBe('@alice #周报')
    expect(parseSharedSearch('a\\ b').conditions.search).toBe('a b')
    expect(parseSharedSearch('#"a\\"b"').conditions.title).toBe('a"b')
    expect(parseSharedSearch('abc\\').conditions.search).toBe('abc')
  })

  it('多个 @ 或 # 只取首个并给出提示', () => {
    expect(parseSharedSearch('@alice @bob #周报 #日报')).toEqual({
      conditions: { author: 'alice', title: '周报', search: '' },
      warnings: ['warnDuplicateAuthor', 'warnDuplicateTitle'],
      hasConditions: true,
    })
  })

  it('空条件与未闭合引号忽略并给出全部提示按优先级排序', () => {
    expect(parseSharedSearch('@ #')).toEqual({
      conditions: { author: '', title: '', search: '' },
      warnings: ['warnEmptyAuthor', 'warnEmptyTitle'],
      hasConditions: false,
    })
    expect(parseSharedSearch('@"" #“”')).toEqual({
      conditions: { author: '', title: '', search: '' },
      warnings: ['warnEmptyAuthor', 'warnEmptyTitle'],
      hasConditions: false,
    })
    expect(parseSharedSearch('#“未闭合 关键词')).toEqual({
      conditions: { author: '', title: '', search: '' },
      warnings: ['warnUnclosedQuote'],
      hasConditions: false,
    })
    expect(parseSharedSearch('"未闭合').warnings).toEqual(['warnUnclosedQuote'])
    expect(parseSharedSearch('#"abc\\').warnings).toEqual(['warnUnclosedQuote'])
    expect(parseSharedSearch('@ @alice @bob # #a #b "x')).toEqual({
      conditions: { author: 'alice', title: 'a', search: '' },
      warnings: [
        'warnUnclosedQuote',
        'warnEmptyAuthor',
        'warnEmptyTitle',
        'warnDuplicateAuthor',
        'warnDuplicateTitle',
      ],
      hasConditions: true,
    })
  })
})
