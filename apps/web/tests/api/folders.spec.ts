import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { create, get, list, move, remove, update } from '@/api/folders'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('api/folders')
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
  parent_id: null,
  name: '工作',
  position: 0,
  created_at: '2026-12-01T08:00:00Z',
  updated_at: '2026-12-01T08:00:00Z',
}
const second = {
  id: 2,
  parent_id: 1,
  name: '项目',
  position: 0,
  created_at: '2026-12-02T08:00:00Z',
  updated_at: '2026-12-02T08:00:00Z',
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.patch.mockReset()
  mocks.delete.mockReset()
})

describe('folders api', () => {
  it('跟随 next 获取全部扁平文件夹分页', async () => {
    mocks.get
      .mockResolvedValueOnce({
        data: { count: 2, next: '/folders/?page=2', previous: null, results: [first] },
      })
      .mockResolvedValueOnce({
        data: { count: 2, next: null, previous: '/folders/', results: [second] },
      })

    await expect(list()).resolves.toEqual([first, second])
    expect(mocks.get).toHaveBeenNthCalledWith(1, '/folders/')
    expect(mocks.get).toHaveBeenNthCalledWith(2, '/folders/?page=2')
  })

  it('访问带尾斜杠的详情、新建、更新与删除端点', async () => {
    const input = { name: '项目', parent_id: 1 }
    mocks.get.mockResolvedValue({ data: first })
    mocks.post.mockResolvedValue({ data: second })
    mocks.patch.mockResolvedValue({ data: { ...first, name: '生活' } })
    mocks.delete.mockResolvedValue({})

    await expect(get(1)).resolves.toEqual(first)
    await expect(create(input)).resolves.toEqual(second)
    await expect(update(1, { name: '生活' })).resolves.toMatchObject({ name: '生活' })
    const moveInput = { parent_id: 1, ordered_ids: [2] }
    mocks.post.mockResolvedValueOnce({ data: [second] })
    await expect(move(2, moveInput)).resolves.toEqual([second])
    await expect(remove(1)).resolves.toBeUndefined()

    expect(mocks.get).toHaveBeenCalledWith('/folders/1/')
    expect(mocks.post).toHaveBeenCalledWith('/folders/', input)
    expect(mocks.post).toHaveBeenCalledWith('/folders/2/move/', moveInput)
    expect(mocks.patch).toHaveBeenCalledWith('/folders/1/', { name: '生活' })
    expect(mocks.delete).toHaveBeenCalledWith('/folders/1/')
  })

  it('所有端点错误都统一转换为 ApiError', async () => {
    const error = new AxiosError('Network Error')
    mocks.get.mockRejectedValue(error)
    mocks.post.mockRejectedValue(error)
    mocks.patch.mockRejectedValue(error)
    mocks.delete.mockRejectedValue(error)

    await expect(list()).rejects.toMatchObject({ kind: 'network' })
    await expect(get(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(create({ name: '工作' })).rejects.toMatchObject({ kind: 'network' })
    await expect(update(1, { parent_id: null })).rejects.toMatchObject({ kind: 'network' })
    await expect(move(1, { ordered_ids: [1] })).rejects.toMatchObject({ kind: 'network' })
    await expect(remove(1)).rejects.toMatchObject({ kind: 'network' })
  })
})
