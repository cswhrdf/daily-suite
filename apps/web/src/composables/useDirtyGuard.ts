import { computed, ref, type ComputedRef, type Ref, type WritableComputedRef } from 'vue'

/** 脏检查与放弃确认所需的表单状态读取器。 */
export interface DirtyGuardOptions {
  /** 读取当前 v-model 的可见性。 */
  readonly isOpen: () => boolean
  /** 判断表单是否存在未保存修改。 */
  readonly isDirty: () => boolean
  /** 处于保存、删除等忙碌状态时忽略关闭请求。 */
  readonly isBusy: () => boolean
  /** 真正允许改变可见性时向上同步。 */
  readonly onChange: (value: boolean) => void
}

/** 一套共享的脏检查与放弃确认状态。 */
export interface DirtyGuard {
  /** 放弃确认对话框是否打开。 */
  readonly discardOpen: Ref<boolean>
  /** 绑定给 v-dialog 的可写可见性。 */
  readonly visible: WritableComputedRef<boolean>
  /** 请求关闭：存在未保存修改时先弹出确认，否则直接关闭。 */
  readonly requestClose: () => void
  /** 取消放弃并保留当前编辑内容。 */
  readonly cancelDiscard: () => void
  /** 确认放弃并关闭编辑界面。 */
  readonly confirmDiscard: () => void
}

/** 统一处理「脏检查 + 关闭前确认」这一组编辑器共有逻辑。 */
export function useDirtyGuard(options: DirtyGuardOptions): DirtyGuard {
  const discardOpen = ref(false)
  const visible = computed({
    get: () => options.isOpen(),
    set: (value: boolean) => {
      if (options.isBusy()) {
        return
      }
      if (!value && options.isDirty()) {
        discardOpen.value = true
        return
      }
      options.onChange(value)
    },
  })

  function requestClose(): void {
    visible.value = false
  }

  function cancelDiscard(): void {
    discardOpen.value = false
  }

  function confirmDiscard(): void {
    discardOpen.value = false
    options.onChange(false)
  }

  return { discardOpen, visible, requestClose, cancelDiscard, confirmDiscard }
}

/** 用 JSON 快照对比判断表单是否偏离最近一次重置后的基线。 */
export function useSnapshotDirty(snapshot: () => string): {
  readonly isDirty: ComputedRef<boolean>
  readonly resetBaseline: () => void
} {
  const baseline = ref('')
  const isDirty = computed(() => baseline.value !== '' && snapshot() !== baseline.value)

  function resetBaseline(): void {
    baseline.value = snapshot()
  }

  return { isDirty, resetBaseline }
}
