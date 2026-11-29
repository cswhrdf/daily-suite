/** 按实体键建立索引；键重复时保留数组中最后一个实体。 */
export function itemsById<T>(
  entities: readonly T[],
  keyFn: (entity: T) => string,
): Record<string, T> {
  return Object.fromEntries(entities.map((entity) => [keyFn(entity), entity] as const))
}

/** 按输入顺序提取实体 ID。 */
export function ids<T>(entities: readonly T[], keyFn: (entity: T) => string): string[] {
  return entities.map(keyFn)
}

/** 创建提交中实体 ID 集合，调用方通过 `add`、`delete` 与 `has` 追踪状态。 */
export function mutationPendingIds(initialIds: Iterable<string> = []): Set<string> {
  return new Set(initialIds)
}

/** 实体展示所需的标签摘要，与各实体接口返回的 `tags` 元素结构一致。 */
export interface TagSummaryLike {
  readonly id: number
  readonly name: string
  readonly color: string
}

/** 把标签主键解析成摘要数组，找不到的标签直接跳过，不产生占位项。 */
export function summarizeTags<T extends TagSummaryLike>(
  tagIds: readonly number[],
  resolve: (id: number) => T | undefined,
): Pick<T, 'id' | 'name' | 'color'>[] {
  return tagIds.flatMap((id) => {
    const tag = resolve(id)
    return tag === undefined ? [] : [{ id: tag.id, name: tag.name, color: tag.color }]
  })
}

/** 乐观更新使用的实体索引：键到实体的映射加上展示顺序。 */
export interface EntityIndex<T> {
  readonly items: Record<string, T>
  readonly ids: string[]
}

/** 把实体按 ID 合并进索引：已存在的键原位替换，新键追加到末尾；返回新对象，不改动入参。 */
export function upsertInto<T>(
  index: EntityIndex<T>,
  entities: readonly T[],
  keyFn: (entity: T) => string,
): EntityIndex<T> {
  const items = { ...index.items }
  const ids = [...index.ids]
  for (const entity of entities) {
    const key = keyFn(entity)
    if (items[key] === undefined) {
      ids.push(key)
    }
    items[key] = entity
  }
  return { items, ids }
}

/** 从索引中移除给定键并返回新对象；不存在的键直接忽略，其余实体的相对顺序不变。 */
export function removeKeysFrom<T>(index: EntityIndex<T>, keys: readonly string[]): EntityIndex<T> {
  const removed = new Set(keys)
  return {
    items: Object.fromEntries(Object.entries(index.items).filter(([key]) => !removed.has(key))),
    ids: index.ids.filter((key) => !removed.has(key)),
  }
}
