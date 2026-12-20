import { beforeEach, describe, expect, it } from 'vitest'

import { requireElement } from '@/utils/dom'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('utils/dom')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('requireElement', () => {
  it('元素存在时原样返回，缺失时抛出包含选择器的错误', () => {
    const host = document.createElement('div')
    expect(requireElement(host, '.host')).toBe(host)
    expect(() => requireElement(null, '.missing-host')).toThrow('缺少模板元素：.missing-host')
  })
})
