import type { Folder } from '@/api/folders'
import type { Note } from '@/api/notes'

export interface FolderTreeNode extends Folder {
  children: FolderTreeNode[]
}

export interface FlatFolderNode {
  folder: FolderTreeNode
  depth: number
}

export type NotesTreeEntry =
  | {
      key: string
      type: 'folder'
      id: number
      folder: FolderTreeNode
      folderEntries: NotesTreeEntry[]
    }
  | { key: string; type: 'note'; id: number; note: Note }

export interface NotesTreeMove {
  type: NotesTreeEntry['type']
  id: number
  parentId: number | null
  orderedIds: number[]
}

/** 右键「移动到…」只给出目标容器，完整同级顺序由容器按现有数据补齐。 */
export interface NotesTreeMoveTarget {
  id: number
  parentId: number | null
}

function byPosition(left: Folder, right: Folder): number {
  return left.position - right.position || left.id - right.id
}

/** 把扁平文件夹组装为树；忽略空条目，缺失父级按根级处理，异常环数据直接截断。 */
export function buildFolderTree(folders: readonly (Folder | null | undefined)[]): FolderTreeNode[] {
  const knownIds = new Set<number>()
  for (const folder of folders) {
    if (folder !== null && folder !== undefined) {
      knownIds.add(folder.id)
    }
  }
  const byParent = new Map<number | null, Folder[]>()
  for (const folder of folders) {
    if (folder === null || folder === undefined) {
      continue
    }
    const parentId =
      folder.parent_id !== null && knownIds.has(folder.parent_id) ? folder.parent_id : null
    const siblings = byParent.get(parentId) ?? []
    siblings.push(folder)
    byParent.set(parentId, siblings)
  }

  function buildLevel(parentId: number | null, ancestors: ReadonlySet<number>): FolderTreeNode[] {
    return (byParent.get(parentId) ?? [])
      .filter((folder) => !ancestors.has(folder.id))
      .sort(byPosition)
      .map((folder) => ({
        ...folder,
        children: buildLevel(folder.id, new Set([...ancestors, folder.id])),
      }))
  }

  return buildLevel(null, new Set())
}

/** 把树压平为缩进列表，供不支持递归虚拟节点的轻量导航使用。 */
export function flattenFolderTree(nodes: readonly FolderTreeNode[], depth = 0): FlatFolderNode[] {
  return nodes.flatMap((folder) => [
    { folder, depth },
    ...flattenFolderTree(folder.children, depth + 1),
  ])
}

/** 返回包含自身在内的全部后代主键，访问集合同时防止异常环数据导致死循环。 */
export function folderDescendantIds(folders: readonly Folder[], folderId: number): Set<number> {
  const descendants = new Set<number>([folderId])
  // Set 迭代器会访问迭代期间新增的元素，因此无需额外维护待访问队列。
  for (const current of descendants) {
    for (const folder of folders) {
      if (folder.parent_id === current && !descendants.has(folder.id)) {
        descendants.add(folder.id)
      }
    }
  }
  return descendants
}

/** 自身与全部后代都不能成为新父级。 */
export function isFolderParentInvalid(
  folders: readonly Folder[],
  folderId: number | null,
  parentId: number | null,
): boolean {
  return (
    folderId !== null && parentId !== null && folderDescendantIds(folders, folderId).has(parentId)
  )
}
