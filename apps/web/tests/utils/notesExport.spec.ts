import { unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'
import {
  collectFolderFiles,
  exportFolderZip,
  exportNoteMarkdown,
  noteMarkdownFile,
  sanitizeFileName,
  uniquePath,
} from '@/utils/notesExport'

import { copyMarkdownNoteFixtures, folderFixtures } from '../fixtures/entities'
import { at } from './data'

const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:mock')
const revokeObjectURL = vi.fn<(url: string) => void>()
const downloads: string[] = []

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/notesExport')
  void allure.layer('unit')
  void allure.severity('normal')
  createObjectURL.mockClear()
  revokeObjectURL.mockClear()
  downloads.length = 0
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectURL,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    downloads.push(document.body.querySelector('a')?.getAttribute('download') ?? '')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function folder(id: number, parentId: number | null, name: string): Folder {
  return { ...at(folderFixtures, 0), id, parent_id: parentId, name }
}

function note(id: number, folderId: number | null, title: string, content: string): Note {
  return {
    ...at(copyMarkdownNoteFixtures(), 0),
    id,
    folder_id: folderId,
    title,
    content_md: content,
  }
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer())
}

describe('导出文件名清理与去重', () => {
  it('清理非法字符、首尾点与空白，空名回退到兜底名', () => {
    expect(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j')
    expect(sanitizeFileName('  ..隐藏标题.  ')).toBe('隐藏标题')
    expect(sanitizeFileName('   ')).toBe('untitled')
    expect(sanitizeFileName('...')).toBe('untitled')
    expect(sanitizeFileName('x'.repeat(200))).toHaveLength(120)
  })

  it('同名路径按出现顺序追加序号，无扩展名时追加在末尾', () => {
    const taken = new Set<string>()
    expect(uniquePath(taken, '笔记.md')).toBe('笔记.md')
    expect(uniquePath(taken, '笔记.md')).toBe('笔记 (2).md')
    expect(uniquePath(taken, '笔记.md')).toBe('笔记 (3).md')
    expect(uniquePath(taken, '无扩展名')).toBe('无扩展名')
    expect(uniquePath(taken, '无扩展名')).toBe('无扩展名 (2)')
  })

  it('单篇笔记导出条目使用清理后的标题与原始 Markdown', () => {
    expect(noteMarkdownFile(note(1, null, 'a/b 决策', '# 决策'))).toEqual({
      path: 'a b 决策.md',
      content: '# 决策',
    })
  })
})

describe('文件夹文档收集', () => {
  it('递归收集子文件夹笔记并保留文件夹链路径，根目录笔记不参与', () => {
    const folders = [folder(1, null, '工作'), folder(2, 1, '项目')]
    const notes = [
      note(1, 2, '项目决策记录', 'A'),
      note(2, 1, '会议清单', 'B'),
      note(3, null, '根笔记', 'C'),
    ]

    expect(collectFolderFiles(at(folders, 0), folders, notes)).toEqual([
      { path: '工作/会议清单.md', content: 'B' },
      { path: '工作/项目/项目决策记录.md', content: 'A' },
    ])
  })

  it('同一目录下的同名笔记追加序号去重', () => {
    const folders = [folder(1, null, '工作'), folder(2, 1, '项目')]
    const notes = [note(1, 1, '周报', 'A'), note(2, 1, '周报', 'B'), note(3, 2, '周报', 'C')]

    expect(collectFolderFiles(at(folders, 0), folders, notes).map((file) => file.path)).toEqual([
      '工作/周报.md',
      '工作/周报 (2).md',
      '工作/项目/周报.md',
    ])
  })

  it('异常环数据在祖先处截断，不会死循环', () => {
    const folders = [folder(1, 2, '工作'), folder(2, 1, '项目')]
    const notes = [note(1, 1, '周报', 'A'), note(2, 2, '项目周报', 'B')]

    expect(collectFolderFiles(at(folders, 0), folders, notes).map((file) => file.path)).toEqual([
      '工作/周报.md',
      '工作/项目/项目周报.md',
    ])
  })

  it('没有任何笔记的文件夹返回空列表', () => {
    expect(collectFolderFiles(folder(9, null, '空'), [], [])).toEqual([])
  })
})

describe('触发本地下载', () => {
  it('导出 Markdown 使用标题文件名与 Markdown 类型，并在下一拍释放地址', async () => {
    const fileName = exportNoteMarkdown(note(7, null, '会议/纪要', '# 纪要'))

    expect(fileName).toBe('会议 纪要.md')
    expect(downloads).toEqual(['会议 纪要.md'])
    const blob = at(createObjectURL.mock.calls, 0)[0]
    expect(blob.type).toBe('text/markdown;charset=utf-8')
    expect(await blob.text()).toBe('# 纪要')
    expect(revokeObjectURL).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock')
    expect(document.body.querySelector('a')).toBeNull()
  })

  it('文件夹导出为保留路径结构的 zip', async () => {
    const folders = [folder(1, null, '工作'), folder(2, 1, '项目')]
    const notes = [note(1, 2, '项目决策记录', 'A'), note(2, 1, '会议清单', 'B')]

    const result = exportFolderZip(at(folders, 0), folders, notes)

    expect(result).toEqual({ fileName: '工作.zip', count: 2 })
    expect(downloads).toEqual(['工作.zip'])
    const blob = at(createObjectURL.mock.calls, 0)[0]
    expect(blob.type).toBe('application/zip')
    const entries = unzipSync(await blobBytes(blob))
    expect(Object.keys(entries).sort()).toEqual(['工作/会议清单.md', '工作/项目/项目决策记录.md'])
    expect(new TextDecoder().decode(entries['工作/项目/项目决策记录.md'])).toBe('A')
  })

  it('空文件夹不触发下载，只返回数量', () => {
    const result = exportFolderZip(folder(9, null, '空'), [], [])

    expect(result).toEqual({ fileName: '空.zip', count: 0 })
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(downloads).toEqual([])
  })
})
