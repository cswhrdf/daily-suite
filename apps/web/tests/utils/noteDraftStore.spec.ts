import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  clearNoteDraft,
  NEW_DRAFT_KEY,
  noteDraftKey,
  readNoteDraft,
  resolveDraftRestore,
  writeNoteDraft,
  writeNoteDraftSync,
  type NoteDraft,
} from '@/utils/noteDraftStore'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/noteDraftStore')
  void allure.layer('unit')
  void allure.severity('normal')
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

interface FakeRequest {
  result: unknown
  error: Error | null
  onsuccess: (() => void) | null
  onerror: (() => void) | null
  onupgradeneeded: (() => void) | null
}

function createRequest(): FakeRequest {
  return { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null }
}

function installFakeIndexedDb(options: { failOpen?: boolean; failRequests?: boolean } = {}): {
  data: Map<string, unknown>
} {
  const data = new Map<string, unknown>()
  const storeNames = new Set<string>()

  function createObjectStoreAccess(): {
    get: (key: string) => FakeRequest
    put: (value: unknown, key: string) => FakeRequest
    delete: (key: string) => FakeRequest
  } {
    return {
      get: (key) => {
        const request = createRequest()
        queueMicrotask(() => {
          if (options.failRequests === true) {
            request.error = new Error('request failed')
            request.onerror?.()
            return
          }
          request.result = data.get(key)
          request.onsuccess?.()
        })
        return request
      },
      put: (value, key) => {
        const request = createRequest()
        queueMicrotask(() => {
          if (options.failRequests === true) {
            request.error = null
            request.onerror?.()
            return
          }
          data.set(key, value)
          request.onsuccess?.()
        })
        return request
      },
      delete: (key) => {
        const request = createRequest()
        queueMicrotask(() => {
          if (options.failRequests === true) {
            request.error = new Error('request failed')
            request.onerror?.()
            return
          }
          data.delete(key)
          request.onsuccess?.()
        })
        return request
      },
    }
  }

  const open = vi.fn(() => {
    const request = createRequest()
    queueMicrotask(() => {
      if (options.failOpen === true) {
        request.error = new Error('open failed')
        request.onerror?.()
        return
      }
      request.result = {
        createObjectStore: (name: string) => {
          storeNames.add(name)
        },
        transaction: () => ({ objectStore: createObjectStoreAccess }),
        close: vi.fn(),
      }
      if (!storeNames.has('drafts')) {
        request.onupgradeneeded?.()
      }
      request.onsuccess?.()
    })
    return request
  })
  vi.stubGlobal('indexedDB', { open })
  return { data }
}

function draftOf(overrides: Partial<NoteDraft> = {}): NoteDraft {
  return {
    noteId: 1,
    title: '草稿标题',
    content_md: '# 本地草稿',
    folder_id: 2,
    baseVersion: 3,
    updatedAt: 100,
    ...overrides,
  }
}

function localRaw(key: string): string | null {
  return localStorage.getItem(`daily-suite.note-draft:${key}`)
}

describe('noteDraftStore', () => {
  it('按笔记主键生成草稿键，新建态使用固定键名', () => {
    expect(noteDraftKey(null)).toBe(NEW_DRAFT_KEY)
    expect(noteDraftKey(12)).toBe('note:12')
  })

  it('异步写入、读取并清理 IndexedDB 草稿，读取时按更新时间取最新来源', async () => {
    const { data } = installFakeIndexedDb()
    const draft = draftOf()

    await writeNoteDraft(draft)
    expect(data.get('note:1')).toEqual(draft)
    await expect(readNoteDraft(1)).resolves.toEqual(draft)
    expect(localRaw('note:1')).toBeNull()

    const newerLocal = draftOf({ content_md: '较新的本地兜底', updatedAt: 200 })
    writeNoteDraftSync(newerLocal)
    await expect(readNoteDraft(1)).resolves.toEqual(newerLocal)

    const olderLocal = draftOf({ content_md: '较旧的本地兜底', updatedAt: 50 })
    writeNoteDraftSync(olderLocal)
    await expect(readNoteDraft(1)).resolves.toEqual(draft)

    await clearNoteDraft(1)
    expect(data.has('note:1')).toBe(false)
    expect(localRaw('note:1')).toBeNull()
    await expect(readNoteDraft(1)).resolves.toBeNull()
  })

  it('IndexedDB 无记录时回退 localStorage，只有本地兜底时可直接读取', async () => {
    installFakeIndexedDb()
    const local = draftOf({ noteId: null, title: '新建', baseVersion: null, folder_id: null })
    writeNoteDraftSync(local)

    await expect(readNoteDraft(null)).resolves.toEqual(local)
  })

  it('IndexedDB 不可用或写入失败时降级 localStorage，读取异常同样回退本地', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const draft = draftOf({ noteId: 2 })
    await writeNoteDraft(draft)
    expect(localRaw('note:2')).toBe(JSON.stringify(draft))
    await expect(readNoteDraft(2)).resolves.toEqual(draft)
    await clearNoteDraft(2)
    expect(localRaw('note:2')).toBeNull()

    installFakeIndexedDb({ failOpen: true })
    const openFailed = draftOf({ noteId: 3 })
    await writeNoteDraft(openFailed)
    expect(localRaw('note:3')).toBe(JSON.stringify(openFailed))
    await expect(readNoteDraft(3)).resolves.toEqual(openFailed)
    await clearNoteDraft(3)

    installFakeIndexedDb({ failRequests: true })
    const requestFailed = draftOf({ noteId: 4 })
    writeNoteDraftSync(requestFailed)
    await writeNoteDraft(requestFailed)
    expect(localRaw('note:4')).toBe(JSON.stringify(requestFailed))
    await expect(readNoteDraft(4)).resolves.toEqual(requestFailed)
    await clearNoteDraft(4)
    expect(localRaw('note:4')).toBeNull()
  })

  it('解析损坏的本地草稿时忽略无效结构，localStorage 抛错时静默降级', async () => {
    vi.stubGlobal('indexedDB', undefined)
    localStorage.setItem('daily-suite.note-draft:note:1', '{bad json')
    await expect(readNoteDraft(1)).resolves.toBeNull()

    const valid = draftOf()
    const invalidVariants: unknown[] = [
      null,
      [],
      { ...valid, noteId: '1' },
      { ...valid, title: 1 },
      { ...valid, content_md: 1 },
      { ...valid, folder_id: '2' },
      { ...valid, baseVersion: '3' },
      { ...valid, updatedAt: '100' },
    ]
    for (const invalid of invalidVariants) {
      localStorage.setItem('daily-suite.note-draft:note:1', JSON.stringify(invalid))
      await expect(readNoteDraft(1)).resolves.toBeNull()
    }

    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    expect(() => {
      writeNoteDraftSync(valid)
    }).not.toThrow()

    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    await expect(clearNoteDraft(1)).resolves.toBeUndefined()
  })

  it('按服务端版本决定恢复、新建或冲突分支', () => {
    const existing = draftOf({ noteId: 5, baseVersion: 2 })
    const fresh = draftOf({ noteId: null, baseVersion: null, folder_id: null })

    expect(resolveDraftRestore(null, 2)).toBeNull()
    expect(resolveDraftRestore(fresh, null)).toEqual({ kind: 'new', draft: fresh })
    expect(resolveDraftRestore(existing, null)).toBeNull()
    expect(resolveDraftRestore(draftOf({ baseVersion: null }), 2)).toBeNull()
    expect(resolveDraftRestore(existing, 2)).toEqual({ kind: 'restore', draft: existing })
    expect(resolveDraftRestore(existing, 4)).toEqual({
      kind: 'conflict',
      draft: existing,
      serverVersion: 4,
    })
    expect(resolveDraftRestore(existing, 1)).toBeNull()
  })
})
