import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'

import { useDirtyGuard, useSnapshotDirty } from '@/composables/useDirtyGuard'

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('composables/useDirtyGuard')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('useDirtyGuard', () => {
  it('干净状态直接关闭并同步可见性', () => {
    const state = reactive({ open: true, dirty: false, busy: false })
    const onChange = vi.fn((value: boolean) => {
      state.open = value
    })
    const guard = useDirtyGuard({
      isOpen: () => state.open,
      isDirty: () => state.dirty,
      isBusy: () => state.busy,
      onChange,
    })

    expect(guard.visible.value).toBe(true)
    guard.requestClose()
    expect(onChange).toHaveBeenCalledWith(false)
    expect(state.open).toBe(false)
    expect(guard.discardOpen.value).toBe(false)
  })

  it('存在未保存修改时先打开放弃确认，可取消或确认', () => {
    const state = reactive({ open: true, dirty: true, busy: false })
    const onChange = vi.fn((value: boolean) => {
      state.open = value
    })
    const guard = useDirtyGuard({
      isOpen: () => state.open,
      isDirty: () => state.dirty,
      isBusy: () => state.busy,
      onChange,
    })

    guard.requestClose()
    expect(guard.discardOpen.value).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(state.open).toBe(true)

    guard.cancelDiscard()
    expect(guard.discardOpen.value).toBe(false)
    expect(onChange).not.toHaveBeenCalled()

    guard.requestClose()
    guard.confirmDiscard()
    expect(guard.discardOpen.value).toBe(false)
    expect(onChange).toHaveBeenLastCalledWith(false)
  })

  it('忙碌时忽略关闭与可见性变更', () => {
    const state = reactive({ open: true, dirty: true, busy: true })
    const onChange = vi.fn((value: boolean) => {
      state.open = value
    })
    const guard = useDirtyGuard({
      isOpen: () => state.open,
      isDirty: () => state.dirty,
      isBusy: () => state.busy,
      onChange,
    })

    guard.requestClose()
    guard.visible.value = false
    guard.visible.value = true
    expect(guard.discardOpen.value).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('可写可见性会转发非关闭方向的变更', () => {
    const state = reactive({ open: false, dirty: false, busy: false })
    const onChange = vi.fn((value: boolean) => {
      state.open = value
    })
    const guard = useDirtyGuard({
      isOpen: () => state.open,
      isDirty: () => state.dirty,
      isBusy: () => state.busy,
      onChange,
    })

    guard.visible.value = true
    expect(onChange).toHaveBeenCalledWith(true)
    expect(state.open).toBe(true)
  })
})

describe('useSnapshotDirty', () => {
  it('基线建立前视为干净，变更后按快照判断', () => {
    const value = ref('a')
    const { isDirty, resetBaseline } = useSnapshotDirty(() => value.value)

    expect(isDirty.value).toBe(false)
    resetBaseline()
    expect(isDirty.value).toBe(false)

    value.value = 'b'
    expect(isDirty.value).toBe(true)

    resetBaseline()
    expect(isDirty.value).toBe(false)
  })
})
