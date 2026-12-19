import { beforeEach, describe, expect, it } from 'vitest'

import { formatDateTime } from '@/utils/format'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('utils/format')
  void allure.layer('unit')
  void allure.severity('low')
})

describe('formatDateTime', () => {
  it('把 ISO 时间字符串格式化为本地可读文本', () => {
    const value = '2026-12-19T10:24:00Z'

    expect(formatDateTime(value)).toBe(new Date(value).toLocaleString())
  })
})
