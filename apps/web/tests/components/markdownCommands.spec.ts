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

  it('删除线为选区包裹 ~~，再次点击取消', () => {
    expect(applyCommand('正文', { from: 0, to: 2 }, 'strikethrough')).toEqual({
      content: '~~正文~~',
      selection: { anchor: 2, head: 4 },
    })
    expect(applyCommand('前~~删~~后', { from: 3, to: 4 }, 'strikethrough')).toEqual({
      content: '前删后',
      selection: { anchor: 1, head: 2 },
    })
    expect(applyCommand('前~~删~~后', { from: 1, to: 6 }, 'strikethrough')).toEqual({
      content: '前删后',
      selection: { anchor: 1, head: 2 },
    })
  })

  it('加粗与斜体对已格式化的选区取消标记', () => {
    // 选区仅涵盖内文（两侧紧邻标记）。
    expect(applyCommand('前**粗**后', { from: 3, to: 4 }, 'bold')).toEqual({
      content: '前粗后',
      selection: { anchor: 1, head: 2 },
    })
    // 选区自身包含两侧标记。
    expect(applyCommand('前**粗**后', { from: 1, to: 6 }, 'bold')).toEqual({
      content: '前粗后',
      selection: { anchor: 1, head: 2 },
    })
    expect(applyCommand('前*斜*后', { from: 2, to: 3 }, 'italic')).toEqual({
      content: '前斜后',
      selection: { anchor: 1, head: 2 },
    })
    expect(applyCommand('前*斜*后', { from: 1, to: 4 }, 'italic')).toEqual({
      content: '前斜后',
      selection: { anchor: 1, head: 2 },
    })
  })

  it('嵌套星号按长度严格匹配，斜体不误删加粗标记', () => {
    // ***文本*** 选内文点加粗：剥掉最外层 ** 留下单星斜体。
    expect(applyCommand('***文本***', { from: 3, to: 5 }, 'bold')).toEqual({
      content: '*文本*',
      selection: { anchor: 1, head: 3 },
    })
    // **加粗** 内文点斜体：双星不算斜体，包裹成 ***加粗***。
    expect(applyCommand('**加粗**', { from: 2, to: 4 }, 'italic')).toEqual({
      content: '***加粗***',
      selection: { anchor: 3, head: 5 },
    })
    // 选区自身带双星或内文尾部带星时，斜体同样不误判为已格式化。
    expect(applyCommand('**加粗**', { from: 0, to: 6 }, 'italic')).toEqual({
      content: '***加粗***',
      selection: { anchor: 1, head: 7 },
    })
    expect(applyCommand('*加粗**', { from: 0, to: 5 }, 'italic')).toEqual({
      content: '**加粗***',
      selection: { anchor: 1, head: 6 },
    })
  })

  it('加粗与斜体可反复切换，斜体按星号段奇偶判定', () => {
    // 加粗区域内点斜体：两边各加一颗星，再点一次剥掉这两颗星回到加粗。
    expect(applyCommand('**aaaa**', { from: 2, to: 6 }, 'italic')).toEqual({
      content: '***aaaa***',
      selection: { anchor: 3, head: 7 },
    })
    expect(applyCommand('***aaaa***', { from: 3, to: 7 }, 'italic')).toEqual({
      content: '**aaaa**',
      selection: { anchor: 2, head: 6 },
    })
    // 斜体区域内点加粗：两边各加两颗星，再点一次剥掉两颗星回到斜体。
    expect(applyCommand('*aaaa*', { from: 1, to: 5 }, 'bold')).toEqual({
      content: '***aaaa***',
      selection: { anchor: 3, head: 7 },
    })
    expect(applyCommand('***aaaa***', { from: 3, to: 7 }, 'bold')).toEqual({
      content: '*aaaa*',
      selection: { anchor: 1, head: 5 },
    })
    // 选区自身包含标记时同样可取消：三层星剥一颗、两层星剥两颗。
    expect(applyCommand('***aaaa***', { from: 0, to: 10 }, 'italic')).toEqual({
      content: '**aaaa**',
      selection: { anchor: 0, head: 8 },
    })
    expect(applyCommand('***aaaa***', { from: 0, to: 10 }, 'bold')).toEqual({
      content: '*aaaa*',
      selection: { anchor: 0, head: 6 },
    })
  })

  it('单侧命中或标记内文为空时降级为包裹，不删除已有字符', () => {
    expect(applyCommand('**加粗', { from: 0, to: 4 }, 'bold')).toEqual({
      content: '****加粗**',
      selection: { anchor: 2, head: 6 },
    })
    expect(applyCommand('a加粗**', { from: 1, to: 3 }, 'bold')).toEqual({
      content: 'a**加粗****',
      selection: { anchor: 3, head: 5 },
    })
    expect(applyCommand('**加粗a', { from: 2, to: 4 }, 'bold')).toEqual({
      content: '****加粗**a',
      selection: { anchor: 4, head: 6 },
    })
    // 选区长于标记但首尾都未命中标记。
    expect(applyCommand('加粗的正文', { from: 0, to: 5 }, 'bold')).toEqual({
      content: '**加粗的正文**',
      selection: { anchor: 2, head: 7 },
    })
    // 仅首部命中标记时同样降级包裹。
    expect(applyCommand('**加粗正文', { from: 0, to: 6 }, 'bold')).toEqual({
      content: '****加粗正文**',
      selection: { anchor: 2, head: 8 },
    })
  })

  it('空选区在已格式化文本内再次点击取消标记，光标留在内文原偏移', () => {
    expect(applyCommand('前**加粗**后', { from: 4, to: 4 }, 'bold')).toEqual({
      content: '前加粗后',
      selection: { anchor: 2, head: 2 },
    })
    expect(applyCommand('**加粗**', { from: 2, to: 2 }, 'bold')).toEqual({
      content: '加粗',
      selection: { anchor: 0, head: 0 },
    })
    expect(applyCommand('第一行\n**粗**', { from: 7, to: 7 }, 'bold')).toEqual({
      content: '第一行\n粗',
      selection: { anchor: 5, head: 5 },
    })
    expect(applyCommand('**粗**\n后', { from: 3, to: 3 }, 'bold')).toEqual({
      content: '粗\n后',
      selection: { anchor: 1, head: 1 },
    })
    // 加粗区域内点斜体：三层星去掉最内层一颗，光标仍在原内文偏移上。
    expect(applyCommand('***aaaa***', { from: 5, to: 5 }, 'italic')).toEqual({
      content: '**aaaa**',
      selection: { anchor: 4, head: 4 },
    })
    // 加粗区间里嵌着斜体时，短星号段被跳过，光标仍可取消外层加粗。
    expect(applyCommand('**a *b* c**', { from: 3, to: 3 }, 'bold')).toEqual({
      content: 'a *b* c',
      selection: { anchor: 1, head: 1 },
    })
  })

  it('空选区未命中成对标记时插入占位，标记内文为空或带首尾空白也不取消', () => {
    expect(applyCommand('正文', { from: 1, to: 1 }, 'strikethrough')).toEqual({
      content: '正~~文本~~文',
      selection: { anchor: 3, head: 5 },
    })
    expect(applyCommand('**甲**乙', { from: 6, to: 6 }, 'bold')).toEqual({
      content: '**甲**乙**文本**',
      selection: { anchor: 8, head: 10 },
    })
    expect(applyCommand('****', { from: 2, to: 2 }, 'bold')).toEqual({
      content: '****文本****',
      selection: { anchor: 4, head: 6 },
    })
    expect(applyCommand('** 文本 **', { from: 4, to: 4 }, 'bold')).toEqual({
      content: '** 文**文本**本 **',
      selection: { anchor: 6, head: 8 },
    })
    // 斜体只认单星：双星内的空选区不做取消。
    expect(applyCommand('**粗**', { from: 3, to: 3 }, 'italic')).toEqual({
      content: '**粗*文本***',
      selection: { anchor: 4, head: 6 },
    })
    // 两段斜体之间的普通文字不算已格式化（内文首尾带空白）。
    expect(applyCommand('*a* b *c*', { from: 4, to: 4 }, 'italic')).toEqual({
      content: '*a* *文本*b *c*',
      selection: { anchor: 5, head: 7 },
    })
  })

  it('围栏代码块与行内代码内不取消已有标记，只包裹选区', () => {
    expect(applyCommand('```\n**粗**\n```', { from: 6, to: 7 }, 'bold')).toEqual({
      content: '```\n****粗****\n```',
      selection: { anchor: 8, head: 9 },
    })
    expect(applyCommand('```\n代码\n```\n**粗**', { from: 13, to: 14 }, 'bold')).toEqual({
      content: '```\n代码\n```\n粗',
      selection: { anchor: 11, head: 12 },
    })
    expect(applyCommand('行内 `**粗**` 文本', { from: 6, to: 7 }, 'bold')).toEqual({
      content: '行内 `****粗****` 文本',
      selection: { anchor: 8, head: 9 },
    })
    // 成对反引号已闭合时不算行内代码，仍可取消标记。
    expect(applyCommand('用 `a` **粗**', { from: 8, to: 9 }, 'bold')).toEqual({
      content: '用 `a` 粗',
      selection: { anchor: 6, head: 7 },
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
