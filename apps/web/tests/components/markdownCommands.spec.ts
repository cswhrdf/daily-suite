import { beforeEach, describe, expect, it } from 'vitest'

import {
  createInsertEdit,
  createMarkdownEdit,
  type MarkdownSelection,
  type MarkdownTextCommand,
} from '@/components/notes/markdownCommands'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/notes/markdownCommands')
  void allure.layer('unit')
  void allure.severity('normal')
})

function applyCommand(
  content: string,
  selection: MarkdownSelection,
  command: MarkdownTextCommand,
): { content: string; selection: { anchor: number; head: number } } {
  const edit = createMarkdownEdit(content, selection, command)
  return {
    content: `${content.slice(0, edit.from)}${edit.insert}${content.slice(edit.to)}`,
    selection: edit.selection,
  }
}

describe('Markdown 文本命令', () => {
  it('加粗与斜体包裹选区，并保留对原文本的选中状态', () => {
    expect(applyCommand('一句正文', { from: 2, to: 4 }, 'bold')).toEqual({
      content: '一句**正文**',
      selection: { anchor: 4, head: 6 },
    })
    expect(applyCommand('一句正文', { from: 4, to: 2 }, 'italic')).toEqual({
      content: '一句*正文*',
      selection: { anchor: 3, head: 5 },
    })
  })

  it('无选区时插入占位文本并把光标定位到占位内', () => {
    expect(applyCommand('', { from: 0, to: 0 }, 'bold')).toEqual({
      content: '**文本**',
      selection: { anchor: 2, head: 4 },
    })
    expect(applyCommand('', { from: 0, to: 0 }, 'codeBlock')).toEqual({
      content: '```\n代码\n```',
      selection: { anchor: 4, head: 6 },
    })
  })

  it('代码块使用三个反引号包裹选区', () => {
    expect(applyCommand('const value = 1', { from: 0, to: 15 }, 'codeBlock')).toEqual({
      content: '```\nconst value = 1\n```',
      selection: { anchor: 4, head: 19 },
    })
  })

  it.each([
    ['heading', '## '],
    ['bulletList', '- '],
    ['orderedList', '1. '],
    ['blockquote', '> '],
  ] as const)('%s 在无选区时为当前行添加前缀并移动光标', (command, prefix) => {
    const result = applyCommand('正文', { from: 1, to: 1 }, command)
    expect(result).toEqual({
      content: `${prefix}正文`,
      selection: { anchor: 1 + prefix.length, head: 1 + prefix.length },
    })
  })

  it('多行列表与引用逐行添加前缀，不错误处理下一行行首', () => {
    expect(applyCommand('第一行\n第二行\n第三行', { from: 0, to: 8 }, 'bulletList')).toEqual({
      content: '- 第一行\n- 第二行\n第三行',
      selection: { anchor: 0, head: 11 },
    })
    expect(applyCommand('第一行\n第二行', { from: 0, to: 7 }, 'blockquote')).toEqual({
      content: '> 第一行\n> 第二行',
      selection: { anchor: 0, head: 11 },
    })
  })

  it('空文档中的行命令可直接生成标记', () => {
    expect(applyCommand('', { from: 0, to: 0 }, 'orderedList')).toEqual({
      content: '1. ',
      selection: { anchor: 3, head: 3 },
    })
  })

  it('插入笔记链接时替换反向选区并把光标放在插入文本末尾', () => {
    expect(createInsertEdit({ from: 5, to: 5 }, '[[标题]]')).toEqual({
      from: 5,
      to: 5,
      insert: '[[标题]]',
      selection: { anchor: 11, head: 11 },
    })
    expect(createInsertEdit({ from: 4, to: 1 }, '[[标题]]')).toEqual({
      from: 1,
      to: 4,
      insert: '[[标题]]',
      selection: { anchor: 7, head: 7 },
    })
  })
})
