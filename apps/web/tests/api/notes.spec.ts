import { AxiosError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  copyShared,
  create,
  get,
  getShared,
  getSharedFolders,
  getSharedIndex,
  list,
  listNext,
  listPage,
  listShared,
  listSharedAuthorFolders,
  listSharedAuthorFoldersNext,
  listSharedAuthorNotes,
  listSharedAuthorNotesNext,
  listSharedAuthors,
  listSharedNext,
  move,
  remove,
  update,
  updateKeepalive,
} from '@/api/notes'
import { clearAccessToken, setAccessToken } from '@/api/token'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('api/notes')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('@/api/http', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    patch: mocks.patch,
    delete: mocks.delete,
  },
}))

const first = {
  id: 1,
  folder_id: 3,
  title: '会议记录',
  content_md: '# 周会\n\n待跟进事项',
  content_text: '周会 待跟进事项',
  position: 0,
  version: 0,
  created_at: '2026-12-01T08:00:00Z',
  updated_at: '2026-12-03T08:00:00Z',
}
const second = {
  id: 2,
  folder_id: null,
  title: '阅读摘记',
  content_md: '**重点**',
  content_text: '重点',
  position: 1,
  version: 0,
  created_at: '2026-12-02T08:00:00Z',
  updated_at: '2026-12-04T08:00:00Z',
}
const detail = { ...first, resolved_plugins: { markdown: true, mermaid: false } }

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.patch.mockReset()
  mocks.delete.mockReset()
})

afterEach(() => {
  clearAccessToken()
  vi.unstubAllGlobals()
})

describe('notes api', () => {
  it('映射首页查询参数，续页不覆盖原游标参数', async () => {
    const firstPage = {
      count: 2,
      next: '/notes/?page=3&ordering=-updated_at',
      previous: '/notes/?ordering=-updated_at',
      results: [first],
    }
    const secondPage = {
      count: 2,
      next: null,
      previous: '/notes/?page=2&ordering=-updated_at',
      results: [second],
    }
    mocks.get.mockResolvedValueOnce({ data: firstPage }).mockResolvedValueOnce({ data: secondPage })

    await expect(
      listPage({ folder: 3, search: '  周会  ', ordering: '-updated_at', page: 2 }),
    ).resolves.toEqual(firstPage)
    await expect(listNext('/notes/?page=3&ordering=-updated_at')).resolves.toEqual(secondPage)
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/notes/', {
      params: { folder: 3, search: '周会', ordering: '-updated_at', page: 2 },
    })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/notes/?page=3&ordering=-updated_at')
  })

  it('自动跟随 next 获取全部笔记分页', async () => {
    mocks.get
      .mockResolvedValueOnce({
        data: { count: 2, next: '/notes/?page=2', previous: null, results: [first] },
      })
      .mockResolvedValueOnce({
        data: { count: 2, next: null, previous: '/notes/', results: [second] },
      })

    await expect(list({ search: ' 重点 ', ordering: 'title' })).resolves.toEqual([first, second])
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/notes/', {
      params: { search: '重点', ordering: 'title' },
    })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/notes/?page=2')
  })

  it('省略空文件夹与空白搜索参数，并支持默认查询', async () => {
    mocks.get.mockResolvedValue({
      data: { count: 0, next: null, previous: null, results: [] },
    })

    await list({ folder: null, search: '   ' })
    await list()
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/notes/', { params: {} })
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/notes/', { params: {} })
  })

  it('访问带尾斜杠的详情、新建、更新与删除端点', async () => {
    const input = { title: '新笔记', content_md: '# 正文', folder_id: 3 }
    mocks.get.mockResolvedValue({ data: detail })
    mocks.post.mockResolvedValue({ data: first })
    mocks.patch.mockResolvedValue({ data: { ...detail, title: '更新', version: 1 } })
    mocks.delete.mockResolvedValue({})

    await expect(get(1)).resolves.toEqual(detail)
    await expect(create(input)).resolves.toEqual(first)
    await expect(update(1, { title: '更新', expected_version: 0 })).resolves.toMatchObject({
      title: '更新',
      version: 1,
      resolved_plugins: { markdown: true, mermaid: false },
    })
    const moveInput = { folder_id: null, ordered_ids: [2, 1] }
    mocks.post.mockResolvedValueOnce({ data: [first] })
    await expect(move(1, moveInput)).resolves.toEqual([first])
    await expect(remove(1)).resolves.toBeUndefined()

    expect(mocks.get).toHaveBeenCalledWith('/notes/1/')
    expect(mocks.post).toHaveBeenCalledWith('/notes/', input)
    expect(mocks.post).toHaveBeenCalledWith('/notes/1/move/', moveInput)
    expect(mocks.patch).toHaveBeenCalledWith('/notes/1/', {
      title: '更新',
      expected_version: 0,
    })
    expect(mocks.delete).toHaveBeenCalledWith('/notes/1/')
  })

  it('页面隐藏兜底请求携带认证头、凭据与 keepalive，无令牌时省略认证头', () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    setAccessToken('token-1')

    updateKeepalive(1, { content_md: '隐藏前正文', expected_version: 2 })
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/notes/1/', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-1',
      },
      body: JSON.stringify({ content_md: '隐藏前正文', expected_version: 2 }),
      credentials: 'include',
      keepalive: true,
    })

    clearAccessToken()
    updateKeepalive(2, { content_md: '匿名兜底' })
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/notes/2/', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_md: '匿名兜底' }),
      credentials: 'include',
      keepalive: true,
    })
  })

  it('页面隐藏兜底请求失败时静默吞掉网络异常', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)

    expect(() => {
      updateKeepalive(1, { content_md: '失败兜底' })
    }).not.toThrow()
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('所有端点错误都统一转换为 ApiError', async () => {
    const error = new AxiosError('Network Error')
    mocks.get.mockRejectedValue(error)
    mocks.post.mockRejectedValue(error)
    mocks.patch.mockRejectedValue(error)
    mocks.delete.mockRejectedValue(error)

    await expect(list()).rejects.toMatchObject({ kind: 'network' })
    await expect(listPage()).rejects.toMatchObject({ kind: 'network' })
    await expect(listNext('/notes/?page=2')).rejects.toMatchObject({ kind: 'network' })
    await expect(get(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(create({ title: '标题', content_md: '正文' })).rejects.toMatchObject({
      kind: 'network',
    })
    await expect(update(1, { folder_id: null })).rejects.toMatchObject({ kind: 'network' })
    await expect(move(1, { ordered_ids: [1] })).rejects.toMatchObject({ kind: 'network' })
    await expect(remove(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(listShared()).rejects.toMatchObject({ kind: 'network' })
    await expect(listSharedNext('/notes/shared/?page=2')).rejects.toMatchObject({
      kind: 'network',
    })
    await expect(getShared(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(getSharedIndex()).rejects.toMatchObject({ kind: 'network' })
    await expect(copyShared(1)).rejects.toMatchObject({ kind: 'network' })
  })

  it('共享笔记列表映射筛选参数、裁剪空白并提供分页游标续页', async () => {
    const sharedPage = {
      count: 1,
      next: '/notes/shared/?page=2',
      previous: null,
      results: [
        {
          id: 9,
          title: '共享笔记',
          content_text: '摘要',
          author: { id: 2, username: 'bob' },
          updated_at: '2026-12-01T08:00:00Z',
          is_public: true,
        },
      ],
    }
    mocks.get.mockResolvedValue({ data: sharedPage })

    await expect(
      listShared({ search: '  关键词 ', author: 'bob', title: '  标题  ', page: 2 }),
    ).resolves.toEqual(sharedPage)
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/notes/shared/', {
      params: { search: '关键词', author: 'bob', title: '标题', page: 2 },
    })

    await listShared()
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/notes/shared/', { params: {} })
    await listShared({ search: '  ', author: '', title: '   ' })
    expect(mocks.get).toHaveBeenNthCalledWith(3, '/notes/shared/', { params: {} })

    await expect(listSharedNext('/notes/shared/?page=2')).resolves.toEqual(sharedPage)
    expect(mocks.get).toHaveBeenNthCalledWith(4, '/notes/shared/?page=2')

    const controller = new AbortController()
    await listShared({ search: '取消' }, { signal: controller.signal })
    expect(mocks.get).toHaveBeenNthCalledWith(5, '/notes/shared/', {
      params: { search: '取消' },
      signal: controller.signal,
    })
  })

  it('访问共享详情与复制动作端点', async () => {
    const detail = {
      id: 9,
      title: '共享笔记',
      content_text: '摘要',
      author: { id: 2, username: 'bob' },
      updated_at: '2026-12-01T08:00:00Z',
      is_public: true,
      content_md: '# 正文',
      resolved_plugins: { mermaid: true },
    }
    mocks.get.mockResolvedValue({ data: detail })
    mocks.post.mockResolvedValue({ data: first })

    await expect(getShared(9)).resolves.toEqual(detail)
    await expect(copyShared(9, { folder_id: 3 })).resolves.toEqual(first)
    await expect(copyShared(9)).resolves.toEqual(first)

    expect(mocks.get).toHaveBeenCalledWith('/notes/shared/9/')
    expect(mocks.post).toHaveBeenNthCalledWith(1, '/notes/shared/9/copy/', { folder_id: 3 })
    expect(mocks.post).toHaveBeenNthCalledWith(2, '/notes/shared/9/copy/', {})
  })

  it('读取共享标题索引端点', async () => {
    const entries = [
      { id: 9, title: '共享笔记', username: 'bob' },
      { id: 10, title: '另一篇', username: 'alice' },
    ]
    mocks.get.mockResolvedValueOnce({ data: entries })

    await expect(getSharedIndex()).resolves.toEqual(entries)
    expect(mocks.get).toHaveBeenCalledWith('/notes/shared/index/')
  })

  it('读取共享路径索引端点并透传请求失败', async () => {
    const entries = [
      { id: 9, title: '共享笔记', username: 'bob', folder_path: ['目录'] },
      { id: 10, title: '根笔记', username: 'alice', folder_path: [] },
    ]
    mocks.get.mockResolvedValueOnce({ data: entries })
    await expect(getSharedFolders()).resolves.toEqual(entries)
    expect(mocks.get).toHaveBeenCalledWith('/notes/shared/folders/')

    mocks.get.mockRejectedValueOnce(new AxiosError('网络失败'))
    await expect(getSharedFolders()).rejects.toMatchObject({ kind: 'network' })
  })

  it('读取共享目录作者层端点并透传请求失败', async () => {
    const authors = [{ id: 1, username: 'alice', note_count: 2 }]
    mocks.get.mockResolvedValueOnce({ data: authors })
    await expect(listSharedAuthors()).resolves.toEqual(authors)
    expect(mocks.get).toHaveBeenCalledWith('/notes/shared/authors/')

    mocks.get.mockRejectedValueOnce(new AxiosError('网络失败'))
    await expect(listSharedAuthors()).rejects.toMatchObject({ kind: 'network' })
  })

  it('读取共享目录文件夹节点首页与下一页并透传请求失败', async () => {
    const page = {
      count: 1,
      next: '/notes/shared/authors/alice/folders/?page=2',
      previous: null,
      results: [{ path: ['工作'], note_count: 1 }],
    }
    mocks.get.mockResolvedValueOnce({ data: page })
    mocks.get.mockResolvedValueOnce({ data: page })
    await expect(listSharedAuthorFolders('alice@example.com')).resolves.toEqual(page)
    expect(mocks.get).toHaveBeenCalledWith('/notes/shared/authors/alice%40example.com/folders/')
    await expect(listSharedAuthorFoldersNext(page.next)).resolves.toEqual(page)
    expect(mocks.get).toHaveBeenCalledWith(page.next)

    mocks.get.mockRejectedValueOnce(new AxiosError('首页失败'))
    await expect(listSharedAuthorFolders('alice')).rejects.toMatchObject({ kind: 'network' })
    mocks.get.mockRejectedValueOnce(new AxiosError('分页失败'))
    await expect(listSharedAuthorFoldersNext('/next')).rejects.toMatchObject({ kind: 'network' })
  })

  it('读取共享目录笔记首页与下一页并透传请求失败', async () => {
    const page = {
      count: 1,
      next: '/notes/shared/authors/alice/notes/?page=2',
      previous: null,
      results: [
        {
          id: 11,
          title: '周报',
          content_text: '正文',
          author: { id: 1, username: 'alice' },
          updated_at: '2026-12-01T08:00:00Z',
          folder_path: ['工作'],
        },
      ],
    }
    mocks.get.mockResolvedValueOnce({ data: page })
    mocks.get.mockResolvedValueOnce({ data: page })
    await expect(listSharedAuthorNotes('alice', '["工作"]')).resolves.toEqual(page)
    expect(mocks.get).toHaveBeenCalledWith('/notes/shared/authors/alice/notes/', {
      params: { folder: '["工作"]' },
    })
    await expect(listSharedAuthorNotesNext(page.next)).resolves.toEqual(page)
    expect(mocks.get).toHaveBeenCalledWith(page.next)

    mocks.get.mockRejectedValueOnce(new AxiosError('首页失败'))
    await expect(listSharedAuthorNotes('alice', 'ungrouped')).rejects.toMatchObject({
      kind: 'network',
    })
    mocks.get.mockRejectedValueOnce(new AxiosError('分页失败'))
    await expect(listSharedAuthorNotesNext('/next')).rejects.toMatchObject({ kind: 'network' })
  })
})
