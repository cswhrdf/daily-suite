import { beforeEach, describe, expect, it } from 'vitest'

import {
  formatNoteLink,
  isValidNoteLinkTitle,
  sanitizeAnchor,
  sanitizeLinkSegment,
} from '@/components/notes/noteLinkSyntax'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/noteLinkSyntax')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('笔记链接语法拼装', () => {
  it('校验可作为 wiki 目标的标题并拒绝非法字符', () => {
    expect(isValidNoteLinkTitle(' 标题 ')).toBe(true)
    expect(isValidNoteLinkTitle('')).toBe(false)
    expect(isValidNoteLinkTitle('   ')).toBe(false)
    expect(isValidNoteLinkTitle('标[题')).toBe(false)
    expect(isValidNoteLinkTitle('标]题')).toBe(false)
    expect(isValidNoteLinkTitle('标\n题')).toBe(false)
    expect(isValidNoteLinkTitle('标\r题')).toBe(false)
  })

  it('清洗别名与锚点片段，并去掉锚点前导井号', () => {
    expect(sanitizeLinkSegment(' a[b]|c\n d ')).toBe('abc  d')
    expect(sanitizeAnchor(' ##小节#二 ')).toBe('小节#二')
    expect(sanitizeAnchor('###')).toBe('')
  })

  it('拼装自己的笔记与公开笔记的别名/锚点八种组合', () => {
    expect(formatNoteLink({ title: ' 标题 ' })).toBe('[[标题]]')
    expect(formatNoteLink({ title: '标题', alias: '别名' })).toBe('[[标题|别名]]')
    expect(formatNoteLink({ title: '标题', anchor: '#小节' })).toBe('[[标题#小节]]')
    expect(formatNoteLink({ title: '标题', anchor: '小节', alias: '别名' })).toBe(
      '[[标题#小节|别名]]',
    )
    expect(formatNoteLink({ username: ' bob ', title: '标题' })).toBe('[[@bob/标题]]')
    expect(formatNoteLink({ username: 'bob', title: '标题', alias: '别名' })).toBe(
      '[[@bob/标题|别名]]',
    )
    expect(formatNoteLink({ username: 'bob', title: '标题', anchor: '小节' })).toBe(
      '[[@bob/标题#小节]]',
    )
    expect(formatNoteLink({ username: 'bob', title: '标题', anchor: '小节', alias: '别名' })).toBe(
      '[[@bob/标题#小节|别名]]',
    )
  })

  it('空别名与锚点段省略，别名等于标题时去重，并清洗非法片段', () => {
    expect(formatNoteLink({ username: null, title: '标题', alias: '', anchor: ' ' })).toBe(
      '[[标题]]',
    )
    expect(formatNoteLink({ username: '', title: '标题', alias: '   ' })).toBe('[[标题]]')
    expect(formatNoteLink({ title: '标题', alias: ' 标题 ', anchor: '#' })).toBe('[[标题]]')
    expect(formatNoteLink({ title: '标题', alias: 'a|b[c]', anchor: '##a|b' })).toBe(
      '[[标题#ab|abc]]',
    )
  })
})
