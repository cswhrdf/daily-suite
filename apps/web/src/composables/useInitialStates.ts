import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'

import type { RequestState } from '@/types/request'

/** 页面级初始状态：区分「首次加载 / 首次失败」与「刷新已有数据」。 */
export interface InitialStates<TError> {
  /** 没有任何可展示内容且请求仍在加载。 */
  loading: ComputedRef<boolean>
  /** 没有任何可展示内容时的错误；已有内容时保持 null。 */
  error: ComputedRef<TError | null>
  /** 是否处于首次失败状态，供模板做布尔判断。 */
  failed: ComputedRef<boolean>
}

/**
 * 依据请求状态与「是否已有可展示内容」推导页面级初始状态。
 *
 * 请求可能在刷新时失败，此时旧内容仍在展示，页面只显示内联错误，
 * 因此已有内容时一律视为非初始失败，避免把缓存内容替换成整页错误态。
 */
export function useInitialStates<TError>(
  request: MaybeRefOrGetter<RequestState<TError> | null | undefined>,
  hasContent: MaybeRefOrGetter<boolean>,
): InitialStates<TError> {
  const loading = computed(() => toValue(request)?.status === 'loading' && !toValue(hasContent))
  const error = computed(() => {
    if (toValue(hasContent)) {
      return null
    }
    return toValue(request)?.error ?? null
  })
  const failed = computed(() => error.value !== null)
  return { loading, error, failed }
}

/** 页面级加载动作的返回值：失败时为 undefined，错误信息由请求状态承载。 */
export interface SafeExecute {
  /** 执行一次加载动作，失败时吞掉异常并返回 undefined。 */
  execute: <T>(action: () => Promise<T>) => Promise<T | undefined>
}

/**
 * 页面级加载封装：把 try/catch 收敛到一处，失败时保留请求状态里的错误，
 * 由内联错误提示与重试按钮继续呈现，页面不再各自重复空 catch。
 */
export function useSafeExecute(): SafeExecute {
  async function execute<T>(action: () => Promise<T>): Promise<T | undefined> {
    try {
      return await action()
    } catch {
      // 请求状态已记录错误，页面统一通过错误提示与重试按钮呈现。
      return undefined
    }
  }
  return { execute }
}
