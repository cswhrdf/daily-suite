/**
 * 笔记与文件夹的纯前端导出。
 *
 * 只读取 store 已有数据，不新增后端接口：单篇笔记导出为 Markdown 文件，
 * 文件夹连同全部子文件夹导出为保留路径结构的 zip 压缩包。
 */
import { strToU8, zipSync } from 'fflate'

import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'

/** 文件名非法字符：路径分隔符、Windows 保留符号与控制字符。 */
// 控制字符是必须清理的非法名称来源，这里的正则匹配本身就是安全过滤。
// eslint-disable-next-line no-control-regex
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g
/** 清理后仍为空时的兜底名。 */
const FALLBACK_NAME = 'untitled'
/** 单段文件名长度上限，避免个别文件系统截断失败。 */
const MAX_NAME_LENGTH = 120

/** 导出条目：压缩包内路径与文件内容。 */
export interface ExportFile {
  path: string
  content: string
}

/** 文件夹导出结果：落盘文件名与实际打包的文档数量。 */
export interface FolderExportResult {
  fileName: string
  count: number
}

/** 把任意标题清理为可安全落盘的文件名（不含扩展名）。 */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(ILLEGAL_NAME_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, MAX_NAME_LENGTH)
    .trim()
  return cleaned === '' ? FALLBACK_NAME : cleaned
}

/** 同一路径冲突时在扩展名前追加序号：a.md → a (2).md。 */
export function uniquePath(taken: Set<string>, path: string): string {
  if (!taken.has(path)) {
    taken.add(path)
    return path
  }
  const dot = path.lastIndexOf('.')
  const base = dot > 0 ? path.slice(0, dot) : path
  const extension = dot > 0 ? path.slice(dot) : ''
  let index = 2
  let candidate = `${base} (${String(index)})${extension}`
  while (taken.has(candidate)) {
    index += 1
    candidate = `${base} (${String(index)})${extension}`
  }
  taken.add(candidate)
  return candidate
}

/** 单篇笔记的 Markdown 导出条目。 */
export function noteMarkdownFile(note: Note): ExportFile {
  return { path: `${sanitizeFileName(note.title)}.md`, content: note.content_md }
}

/**
 * 递归收集文件夹（含全部子文件夹）下的笔记，路径保留文件夹链。
 *
 * 同名路径按出现顺序追加序号去重；异常环数据在祖先集合处截断，不会死循环。
 */
export function collectFolderFiles(
  folder: Folder,
  folders: readonly Folder[],
  notes: readonly Note[],
): ExportFile[] {
  const childrenByParent = new Map<number, Folder[]>()
  for (const item of folders) {
    if (item.parent_id === null) {
      continue
    }
    const siblings = childrenByParent.get(item.parent_id) ?? []
    siblings.push(item)
    childrenByParent.set(item.parent_id, siblings)
  }
  const notesByFolder = new Map<number, Note[]>()
  for (const note of notes) {
    if (note.folder_id === null) {
      continue
    }
    const siblings = notesByFolder.get(note.folder_id) ?? []
    siblings.push(note)
    notesByFolder.set(note.folder_id, siblings)
  }

  const taken = new Set<string>()
  const files: ExportFile[] = []
  const walk = (current: Folder, prefix: string, ancestors: ReadonlySet<number>): void => {
    if (ancestors.has(current.id)) {
      return
    }
    const nextAncestors = new Set([...ancestors, current.id])
    const directory = `${prefix}${sanitizeFileName(current.name)}/`
    for (const note of notesByFolder.get(current.id) ?? []) {
      files.push({
        path: uniquePath(taken, `${directory}${sanitizeFileName(note.title)}.md`),
        content: note.content_md,
      })
    }
    for (const child of childrenByParent.get(current.id) ?? []) {
      walk(child, directory, nextAncestors)
    }
  }
  walk(folder, '', new Set())
  return files
}

/** 触发浏览器本地下载；对象地址在下一拍释放，避免个别浏览器取不到数据。 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 0)
}

/** 导出单篇笔记为 Markdown，并返回落盘文件名。 */
export function exportNoteMarkdown(note: Note): string {
  const file = noteMarkdownFile(note)
  downloadBlob(new Blob([file.content], { type: 'text/markdown;charset=utf-8' }), file.path)
  return file.path
}

/** 把文件夹下全部笔记打包为 zip；没有文档时只返回数量，不触发下载。 */
export function exportFolderZip(
  folder: Folder,
  folders: readonly Folder[],
  notes: readonly Note[],
): FolderExportResult {
  const files = collectFolderFiles(folder, folders, notes)
  const fileName = `${sanitizeFileName(folder.name)}.zip`
  if (files.length === 0) {
    return { fileName, count: 0 }
  }
  const entries: Record<string, Uint8Array> = {}
  for (const file of files) {
    entries[file.path] = strToU8(file.content)
  }
  const archive = zipSync(entries)
  downloadBlob(new Blob([new Uint8Array(archive)], { type: 'application/zip' }), fileName)
  return { fileName, count: files.length }
}
