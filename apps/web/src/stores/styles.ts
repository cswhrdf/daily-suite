import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ApiError } from '@/api/errors'
import {
  createStyle,
  deleteStyle,
  listStyles,
  setStyleGlobal,
  updateStyle,
  type NoteStyle,
  type NoteStyleCreateInput,
  type NoteStylePatch,
} from '@/api/styles'
import { createRequestState, type RequestState } from '@/types/request'

/** 样式模板列表、全局绑定与会话内选中态。 */
export const useStylesStore = defineStore('styles', () => {
  const styles = ref<NoteStyle[]>([])
  const listRequest = ref<RequestState<ApiError>>(createRequestState<ApiError>())
  const pendingIds = ref<Set<string>>(new Set())
  const selectedId = ref<number | null>(null)

  /** 当前用户是否存在全局绑定；树面板标题与说明卡据此显示聚合状态。 */
  const hasGlobalBinding = computed(() => styles.value.some((style) => style.is_global))
  /** 当前全局绑定的样式份数；多选语义下可以大于 1。 */
  const globalBindingCount = computed(() => styles.value.filter((style) => style.is_global).length)

  function replaceStyle(next: NoteStyle): void {
    styles.value = styles.value.map((item) => (item.id === next.id ? next : item))
  }

  function removeFromList(id: number): void {
    styles.value = styles.value.filter((item) => item.id !== id)
    if (selectedId.value === id) {
      selectedId.value = styles.value[0]?.id ?? null
    }
  }

  async function fetchStyles(): Promise<void> {
    listRequest.value.status = listRequest.value.lastLoadedAt === null ? 'loading' : 'refreshing'
    listRequest.value.error = null
    try {
      const next = await listStyles()
      styles.value = [...next]
      if (selectedId.value !== null && !next.some((style) => style.id === selectedId.value)) {
        selectedId.value = next[0]?.id ?? null
      }
      listRequest.value.status = 'success'
      listRequest.value.lastLoadedAt = Date.now()
    } catch (error: unknown) {
      const apiError = error as ApiError
      listRequest.value.status = 'error'
      listRequest.value.error = apiError
      throw apiError
    }
  }

  async function create(input: NoteStyleCreateInput): Promise<NoteStyle | undefined> {
    const key = 'style:create'
    if (pendingIds.value.has(key)) {
      return undefined
    }
    pendingIds.value.add(key)
    try {
      const created = await createStyle(input)
      styles.value = [created, ...styles.value]
      selectedId.value = created.id
      return created
    } finally {
      pendingIds.value.delete(key)
    }
  }

  async function update(
    id: NoteStyle['id'],
    input: NoteStylePatch,
  ): Promise<NoteStyle | undefined> {
    const key = `style:${String(id)}`
    if (!styles.value.some((style) => style.id === id) || pendingIds.value.has(key)) {
      return undefined
    }
    pendingIds.value.add(key)
    try {
      const updated = await updateStyle(id, input)
      replaceStyle(updated)
      return updated
    } finally {
      pendingIds.value.delete(key)
    }
  }

  async function remove(id: NoteStyle['id']): Promise<boolean> {
    const key = `style:${String(id)}`
    if (!styles.value.some((style) => style.id === id) || pendingIds.value.has(key)) {
      return false
    }
    pendingIds.value.add(key)
    try {
      await deleteStyle(id)
      removeFromList(id)
      return true
    } finally {
      pendingIds.value.delete(key)
    }
  }

  /** 切换全局绑定：成功后就地更新该样式，失败向上抛出由调用方回滚提示。 */
  async function toggleGlobal(id: NoteStyle['id'], bound: boolean): Promise<NoteStyle> {
    const key = `global:${String(id)}`
    if (pendingIds.value.has(key)) {
      return styles.value.find((style) => style.id === id) as NoteStyle
    }
    pendingIds.value.add(key)
    try {
      const updated = await setStyleGlobal(id, bound)
      replaceStyle(updated)
      return updated
    } finally {
      pendingIds.value.delete(key)
    }
  }

  function select(id: number | null): void {
    selectedId.value = id
  }

  function isPending(id: NoteStyle['id']): boolean {
    return (
      pendingIds.value.has(`style:${String(id)}`) || pendingIds.value.has(`global:${String(id)}`)
    )
  }

  return {
    styles,
    listRequest,
    pendingIds,
    selectedId,
    hasGlobalBinding,
    globalBindingCount,
    fetchStyles,
    create,
    update,
    remove,
    toggleGlobal,
    select,
    isPending,
  }
})
