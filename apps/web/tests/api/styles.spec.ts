import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createStyle, deleteStyle, listStyles, setStyleGlobal, updateStyle } from '@/api/styles'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('api/styles')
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

const style = {
  id: 3,
  name: '论文排版',
  css: '.paper{font-size:14px}',
  is_global: false,
  updated_at: '2026-12-03T08:00:00Z',
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.patch.mockReset()
  mocks.delete.mockReset()
})

describe('styles api', () => {
  it('读取非分页样式模板数组', async () => {
    mocks.get.mockResolvedValue({ data: [style] })

    await expect(listStyles()).resolves.toEqual([style])
    expect(mocks.get).toHaveBeenCalledWith('/note-styles/')
  })

  it('新建、更新与删除样式模板并统一带尾斜杠', async () => {
    mocks.post.mockResolvedValue({ data: style })
    mocks.patch.mockResolvedValue({ data: { ...style, name: '新名称' } })
    mocks.delete.mockResolvedValue({})

    await expect(createStyle({ name: '论文排版', css: '.paper{}' })).resolves.toEqual(style)
    await expect(updateStyle(3, { name: '新名称' })).resolves.toMatchObject({ name: '新名称' })
    await expect(deleteStyle(3)).resolves.toBeUndefined()

    expect(mocks.post).toHaveBeenCalledWith('/note-styles/', { name: '论文排版', css: '.paper{}' })
    expect(mocks.patch).toHaveBeenCalledWith('/note-styles/3/', { name: '新名称' })
    expect(mocks.delete).toHaveBeenCalledWith('/note-styles/3/')
  })

  it('切换全局绑定提交 bound 布尔值并返回更新后的样式', async () => {
    mocks.post.mockResolvedValue({ data: { ...style, is_global: true } })

    await expect(setStyleGlobal(3, true)).resolves.toMatchObject({ is_global: true })
    expect(mocks.post).toHaveBeenCalledWith('/note-styles/3/global-bind/', { bound: true })
  })

  it('所有端点错误都统一转换为 ApiError', async () => {
    const error = new AxiosError('Network Error')
    mocks.get.mockRejectedValue(error)
    mocks.post.mockRejectedValue(error)
    mocks.patch.mockRejectedValue(error)
    mocks.delete.mockRejectedValue(error)

    await expect(listStyles()).rejects.toMatchObject({ kind: 'network' })
    await expect(createStyle({ name: '样式' })).rejects.toMatchObject({ kind: 'network' })
    await expect(updateStyle(1, { css: '' })).rejects.toMatchObject({ kind: 'network' })
    await expect(deleteStyle(1)).rejects.toMatchObject({ kind: 'network' })
    await expect(setStyleGlobal(1, false)).rejects.toMatchObject({ kind: 'network' })
  })
})
