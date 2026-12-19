import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getMe } from '@/api/auth'

beforeEach(() => {
  void allure.epic('认证')
  void allure.feature('api/auth')
  void allure.layer('unit')
  void allure.severity('normal')
})

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('@/api/http', () => ({
  default: { get: mocks.get },
}))

beforeEach(() => {
  mocks.get.mockReset()
})

describe('auth api', () => {
  it('读取当前用户信息并带上尾斜杠', async () => {
    mocks.get.mockResolvedValue({ data: { id: 7, username: 'alice' } })

    await expect(getMe()).resolves.toEqual({ id: 7, username: 'alice' })
    expect(mocks.get).toHaveBeenCalledWith('/auth/me/')
  })

  it('请求失败统一转换为 ApiError', async () => {
    mocks.get.mockRejectedValue(new AxiosError('Network Error'))

    await expect(getMe()).rejects.toMatchObject({ kind: 'network' })
  })
})
