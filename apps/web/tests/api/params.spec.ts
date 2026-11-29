import { beforeEach, describe, expect, it } from 'vitest'

import { compactParams } from '@/api/params'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('api/params')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('compactParams', () => {
  it('丢弃 undefined 与 null，保留数字、布尔、普通字符串与空字符串', () => {
    expect(
      compactParams({ tag: undefined, parent: null, position: 0, overdue: false, note: '' }),
    ).toEqual({ position: 0, overdue: false, note: '' })
  })

  it('全部取值为空时返回空对象', () => {
    expect(compactParams({})).toEqual({})
    expect(compactParams({ tag: undefined, parent: null })).toEqual({})
  })
})
