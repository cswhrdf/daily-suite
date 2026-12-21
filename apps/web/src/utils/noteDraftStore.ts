/**
 * 笔记正文本地草稿存储与恢复判定。
 *
 * 常规写入使用 IndexedDB 异步落盘，键为 `note:<id>` 或新建态 `draft:new`；
 * 页面 `pagehide` 等无法等待异步写入的时机改用 localStorage 同步兜底。
 * 读取时合并两个来源并按 `updatedAt` 取最新，清理时同时移除两处记录。
 */

/** 一份尚未同步到服务端的笔记草稿。 */
export interface NoteDraft {
  /** 归属笔记主键；新建态为 null。 */
  noteId: number | null
  title: string
  content_md: string
  folder_id: number | null
  /** 草稿开始编辑时对应的服务端版本号；新建态为 null。 */
  baseVersion: number | null
  /** 本地最后写入时间戳（毫秒），用于在两个存储来源间取较新者。 */
  updatedAt: number
}

/** 刷新后对本地草稿的恢复判定结果。 */
export type DraftRestoreDecision =
  | { kind: 'new'; draft: NoteDraft }
  | { kind: 'restore'; draft: NoteDraft }
  | { kind: 'conflict'; draft: NoteDraft; serverVersion: number }

const DB_NAME = 'daily-suite-note-drafts'
const DB_VERSION = 1
const STORE_NAME = 'drafts'
const DRAFT_STORAGE_PREFIX = 'daily-suite.note-draft:'

/** 新建态草稿的固定键名。 */
export const NEW_DRAFT_KEY = 'draft:new'

/** 笔记草稿在 IndexedDB 与 localStorage 中共享的键名。 */
export function noteDraftKey(noteId: number | null): string {
  return noteId === null ? NEW_DRAFT_KEY : `note:${String(noteId)}`
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number'
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || typeof value === 'number'
}

function parseDraft(raw: unknown): NoteDraft | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const record = raw as Record<string, unknown>
  const { noteId, title, content_md, folder_id, baseVersion, updatedAt } = record
  if (
    !isNullableNumber(noteId) ||
    !isString(title) ||
    !isString(content_md) ||
    !isNullableNumber(folder_id) ||
    !isNullableNumber(baseVersion) ||
    !isNumber(updatedAt)
  ) {
    return null
  }
  return { noteId, title, content_md, folder_id, baseVersion, updatedAt }
}

function localKey(key: string): string {
  return `${DRAFT_STORAGE_PREFIX}${key}`
}

function readLocalDraft(key: string): NoteDraft | null {
  try {
    const raw = localStorage.getItem(localKey(key))
    return raw === null ? null : parseDraft(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

function writeLocalDraft(key: string, draft: NoteDraft): void {
  try {
    localStorage.setItem(localKey(key), JSON.stringify(draft))
  } catch {
    // 本地存储不可用或已满时静默降级：当前页面内的编辑状态不受影响。
  }
}

function removeLocalDraft(key: string): void {
  try {
    localStorage.removeItem(localKey(key))
  } catch {
    // 清理失败不阻断保存成功后的流程，后续写入会覆盖旧值。
  }
}

function toError(error: DOMException | null, fallback: string): Error {
  return error ?? new Error(fallback)
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result)
    }
    request.onerror = () => {
      reject(toError(request.error, 'IndexedDB 请求失败'))
    }
  })
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => {
      resolve(request.result)
    }
    request.onerror = () => {
      reject(toError(request.error, 'IndexedDB 打开失败'))
    }
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB 不可用')
  }
  const database = await openDatabase()
  try {
    const transaction = database.transaction(STORE_NAME, mode)
    return await requestResult(action(transaction.objectStore(STORE_NAME)))
  } finally {
    database.close()
  }
}

async function readIndexedDraft(key: string): Promise<unknown> {
  return withStore('readonly', (store) => store.get(key))
}

async function writeIndexedDraft(key: string, draft: NoteDraft): Promise<void> {
  await withStore('readwrite', (store) => store.put(draft, key))
}

async function removeIndexedDraft(key: string): Promise<void> {
  await withStore('readwrite', (store) => store.delete(key))
}

/** 异步写入本地草稿；IndexedDB 不可用或失败时降级写 localStorage。 */
export async function writeNoteDraft(draft: NoteDraft): Promise<void> {
  const key = noteDraftKey(draft.noteId)
  try {
    await writeIndexedDraft(key, draft)
  } catch {
    writeLocalDraft(key, draft)
  }
}

/** 同步写入 localStorage 兜底，供 `pagehide` 等无法等待异步落盘的时机调用。 */
export function writeNoteDraftSync(draft: NoteDraft): void {
  writeLocalDraft(noteDraftKey(draft.noteId), draft)
}

/** 读取指定笔记（或新建态）的本地草稿，两处来源并存时取 `updatedAt` 最新者。 */
export async function readNoteDraft(noteId: number | null): Promise<NoteDraft | null> {
  const key = noteDraftKey(noteId)
  const local = readLocalDraft(key)
  let indexed: NoteDraft | null
  try {
    indexed = parseDraft(await readIndexedDraft(key))
  } catch {
    return local
  }
  if (indexed === null) {
    return local
  }
  if (local === null || local.updatedAt <= indexed.updatedAt) {
    return indexed
  }
  return local
}

/** 清理指定笔记（或新建态）的本地草稿，保存成功或用户放弃修改后调用。 */
export async function clearNoteDraft(noteId: number | null): Promise<void> {
  const key = noteDraftKey(noteId)
  try {
    await removeIndexedDraft(key)
  } catch {
    // IndexedDB 不可用时只需保证 localStorage 中的兜底副本被移除。
  }
  removeLocalDraft(key)
}

/**
 * 根据本地草稿与服务端版本决定恢复方式。
 *
 * 无 `noteId` 时按新建草稿恢复；有 `noteId` 时，服务端版本与 `baseVersion`
 * 一致则恢复为未保存态，更新则进入冲突提示，其余情况（笔记已不存在或版本
 * 异常回退）返回 null 交给调用方忽略。
 */
export function resolveDraftRestore(
  draft: NoteDraft | null,
  serverVersion: number | null,
): DraftRestoreDecision | null {
  if (draft === null) {
    return null
  }
  if (draft.noteId === null) {
    return { kind: 'new', draft }
  }
  if (serverVersion === null || draft.baseVersion === null) {
    return null
  }
  if (serverVersion === draft.baseVersion) {
    return { kind: 'restore', draft }
  }
  if (serverVersion > draft.baseVersion) {
    return { kind: 'conflict', draft, serverVersion }
  }
  return null
}
