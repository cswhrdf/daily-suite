# 笔记正文自动保存与未保存保护 · 交互设计规范

> 仅前端 UI/UX 设计说明，不含业务实现；落地由实施代理负责。沿用 `NotesView.vue` 现有文档头结构、`AppConfirmDialog.vue` 的对话框样式、`docs/design/theme-styles.md` 的 `--v-theme-*` / `--v-style-*` token 与既有 i18n 命名空间 `notes.editor.*` / `notes.feedback.*`；不新增配色、圆角档、阴影、字体或 CSS class 体系外的视觉概念。

## 0. 现状 → 增量

| 维度 | 现状 | 本次设计 |
| --- | --- | --- |
| 顶栏保存状态 | 两态：已保存（success 圆点）/ 未保存（warning 圆点），`data-test="note-save-status"` | **五态**：`saved / saving / unsaved / offline / conflict`，沿用同一位置与根 `data-test`，新增 `data-state` |
| 刚保存反馈 | 无 | `saved` 内短暂 1.5s 反馈（success 对勾图标），不改变文案与布局 |
| 冲突处理 | 无 | 409 版本冲突对话框（保留我的版本 / 加载服务器版本 / 稍后处理） |
| 路由离开保护 | 无 | 三按钮确认对话框（保存并离开 / 放弃修改 / 取消） |
| 本地草稿恢复 | 无 | 正文上方横幅提示条（恢复正文 / 忽略 / 关闭） |
| 移动端 | 文档头 `flex-wrap`、对话框 `fullscreen` + `rounded="0"` | 沿用；新增窄屏状态文案压缩与弹窗按钮纵向堆叠规则 |

---

## 1. 顶栏保存状态五态映射

### 1.1 结构与位置（不变）

保留在文档头 `notes-editor-doc-header` 中：`<note-share-toggle>` 之后、`v-btn-toggle` 视图切换与手动保存按钮之前；沿用现有 `notes-editor-save-status` / `notes-editor-save-dot` 类名。外层 `span.notes-editor-save-status` 为 flex 容器并承载 `data-just-saved`；`data-test="note-save-status"` 与 `data-state` 放在只包含状态文本的 live region 节点上，可聚焦的冲突入口按钮作为其兄弟节点，避免读屏把整块当原子区重复播报：

```html
<span
  class="notes-editor-save-status"
  :class="[`notes-editor-save-status-${state}`, { 'notes-editor-save-status-just-saved': justSaved }]"
  :data-just-saved="justSaved ? 'true' : undefined"
>
  <!-- 仅 conflict 时：可点击的冲突入口按钮（aria-label=查看版本冲突，图标 mdi-alert-circle-outline） -->
  <!-- <v-btn data-test="note-save-conflict-open" ... /> -->
  <span
    class="notes-editor-save-status-live"
    :data-state="state"
    data-test="note-save-status"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    <!-- 非 conflict：图形 dot 或 v-icon，aria-hidden="true" -->
    <!-- 文案：<span class="notes-editor-save-status-label">{{ label }}</span> -->
  </span>
</span>
```

- 图标/圆点容器统一为 `14px` 宽（`.notes-editor-save-status-icon`，`display:inline-flex; justify-content:center; flex-shrink:0`），避免圆点 6px 与图标 14px 切换时顶栏抖动。
- `role="status"` + `aria-live="polite"` + `aria-atomic="true"` 挂在不重建的根节点上，仅替换内部文本节点，保证读屏只在状态切换时播报，不因每次按键重复播报。
- 文案短于 4 个全角字符，根元素 `flex-shrink: 0; white-space: nowrap`；面包屑已有 `min-width:0 + 省略号`，优先压缩面包屑而非状态。

### 1.2 五态映射表

| 内部状态 | 中文文案（默认） | 中文窄屏短文案 | 英文文案（建议） | 图形呈现 | 动效 / reduced-motion | 颜色 token | `data-test` / 属性 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `saved` | 已保存 | 已保存（窄屏仅保留点/对勾，文案视觉隐藏、读屏仍可读） | Saved | 常态：6px 圆点（success）；**刚保存成功 1.5s 内**：`mdi-check-circle-outline` 14px（success） | 无动效；仅图标静态替换（reduce 无需新增规则） | 正文与图形 `rgb(var(--v-theme-success))` | 根 `data-test="note-save-status"`、`data-state="saved"`；`justSaved` 为真时必须输出 `data-just-saved="true"`，否则不输出该属性 |
| `saving` | 保存中… | 保存中… | Saving… | `mdi-progress-clock` 14px（info 色），可加缓慢旋转（1.2s linear infinite） | 旋转动画；`prefers-reduced-motion: reduce` 时 `animation: none`，降级为静态图标 | 文案 `rgb(var(--v-theme-on-surface-variant))`；图标 `rgb(var(--v-theme-info))` | 根 `data-state="saving"` |
| `unsaved` | 未保存 | 未保存 | Unsaved | 6px 圆点（warning，沿用现状） | 无动效 | 正文与圆点 `rgb(var(--v-theme-warning))` | 根 `data-state="unsaved"`（保留类 `notes-editor-save-status-unsaved`） |
| `offline` | 离线排队 | 离线 | Queued offline（窄屏可用 Offline） | `mdi-cloud-off-outline` 14px | 无动效（避免用闪动制造焦虑） | 正文与图标 `rgb(var(--v-theme-warning))` | 根 `data-state="offline"` |
| `conflict` | 冲突 | 冲突 | Conflict | 状态文本置于 live region 内；可点击 `v-btn` 作为兄弟节点（`size="small"`、`variant="text"`、`color="error"`、`icon="mdi-alert-circle-outline"`、`aria-label` 用完整动作文案「查看版本冲突」） | 无动效 | 文案与图标 `rgb(var(--v-theme-error))` | 文本节点根 `data-state="conflict"`；按钮 `data-test="note-save-conflict-open"` |

要点：

1. **已保存 vs 未保存**：`saved` 使用 success 圆点/对勾 +「已保存」；`unsaved` 使用 warning 圆点 +「未保存」。两者文案保持现有 i18n key（`notes.editor.status.saved` / `unsaved`），确保既有测试与用户习惯不变。
2. **「刚保存成功」短暂反馈**：仅 `justSaved === true` 的约 1.5s 窗口内把圆点静态替换为 `mdi-check-circle-outline`（图标容器宽度固定 14px，布局不位移），文案仍是「已保存」；**不引入任何动效**（淡入/缩放/过渡均不加），`prefers-reduced-motion` 无需新增规则；根元素在 `justSaved` 为真时输出 `data-just-saved="true"`，保留 `notes-editor-save-status-just-saved` 类名。
3. **`saving` 与 `unsaved` 的区分**：防抖等待期仍显示「未保存」（warning）；真正发出 PATCH 后才进入「保存中…」。
4. **`conflict` 的可恢复入口**：用户关闭冲突对话框（「稍后处理」）后停留 `conflict` 状态，顶栏状态变为可点击按钮，点击重新打开冲突对话框；`conflict` 状态下自动保存暂停，本地继续编辑只更新本地内容，不再自动 PATCH。
5. **`offline`**：自动保存失败（网络错误或 5xx）进入重试队列时显示「离线排队」，warning 色表示「内容仍在本地、会自动重试」，不应用 error 色（error 保留给 `conflict` 等需用户决策的状态）。
6. 左侧树行的 `note-saved-indicator` 不在本次范围内，保持既有逻辑不变。

### 1.3 窄屏压缩策略（`width < 600px`）

- 使用 `useDisplay().xs` 或同断点 CSS 切换短文案：
  - `saved`：`.notes-editor-save-status-label` 采用视觉隐藏（`clip`/`clip-path` 的 sr-only 写法，保留在读屏树中，**不要 `display:none`**），仅显示圆点/对勾（`justSaved` 期间保留 14px 对勾图标作为唯一成功信号）；根元素**不加 `title`**（窄屏无悬停、读屏已可读，避免与 `aria-live` 重复）。
  - `saving`：可同样视觉隐藏文案只留旋转图标（可选），或显示「保存中…」；建议只留图标，读屏仍读出完整状态。
  - `unsaved / offline / conflict`：显示短文案「未保存 / 离线 / 冲突」。
- 文档头 `flex-wrap: wrap` 已允许换行：当面包屑 + 反链 + 分享开关 + 状态 + 视图切换 + 保存按钮超宽时，状态块保持 `white-space: nowrap` 不折行，整体由 flex 换行消化，避免文字被截断成碎片。
- 文档头左右内边距窄屏仍为 `--v-style-spacing-2`（8px），不额外加宽状态区域。

---

## 2. 409 版本冲突对话框

沿用现有弹窗结构：`v-dialog` + `v-card rounded="lg"`、`max-width="440"`、`v-card-actions` 右对齐；移动端 `:fullscreen="smAndDown"`、`:rounded="smAndDown ? '0' : 'lg'"`。

### 2.1 内容与层级

| 元素 | 文案（中文 / 英文建议） | 规格 |
| --- | --- | --- |
| 标题 | 检测到版本冲突 / Version conflict detected | `v-card-title`，默认样式 |
| 说明 | 这篇笔记已在其他窗口或设备上更新。你当前编辑的内容尚未覆盖服务器版本。 / This note was updated in another window or on another device. Your current edits have not overwritten the server version. | `v-card-text` 正文，`text-body-2`，`text-medium-emphasis` 仅用于次级提示 |
| 次级提示（可选） | 保留我的版本会以当前正文覆盖服务器上的改动。 / Keeping my version will overwrite the changes on the server. | 紧随说明，`text-caption text-medium-emphasis`，不放进 `v-alert` 以控制层级 |
| 错误提示（操作失败时） | 操作失败，请重试：{message}（或 `notes.feedback.rollback` 复用） | 说明下方 `v-alert variant="tonal" color="error" density="compact"`，`data-test="note-conflict-error"` |

### 2.2 动作层级、颜色与顺序

桌面端（`v-card-actions` 右对齐，顺序从左到右）：

1. **稍后处理**（关闭语义）：`variant="text"`、默认文字色、`data-test="note-conflict-dismiss"`。关闭对话框**不丢弃任何本地正文**，保持 `conflict` 状态，可从顶栏状态按钮重新打开；不提供额外右上角 `×` 以免出现两个含义相同的关闭入口。
2. **加载服务器版本**（丢弃本地修改的破坏性分支）：`variant="outlined"`、`color="error"`、`data-test="note-conflict-load-server"`。不设为默认主按钮；点击后重拉详情回填正文、推进 `savedSnapshot`、清理本地草稿，关闭对话框回到 `saved`。
3. **保留我的版本**（推荐主操作）：`variant="flat"`、`color="primary"`、`data-test="note-conflict-keep-mine"`。使用服务器当前最新 `version` 重试 PATCH 覆盖；成功后关闭对话框回到 `saved`。

> 颜色语义：两个具体动作都可能破坏一侧数据，但「保留我的版本」保留用户当前劳动成果，作为主按钮（primary）；「加载服务器版本」以 error 轮廓提示其会丢弃本地修改；「稍后处理」为安全的文本按钮。复用 `error` / `primary` / `on-*`，不引入新色。

### 2.3 禁用态、加载态与关闭语义

- 选择任一具体动作后：该按钮 `:loading="conflictBusy"`，三个按钮全部 `disabled`（含「稍后处理」），对话框 `:persistent="conflictBusy"`（禁用 ESC / 点击遮罩关闭），并在 `v-card` 上设 `:aria-busy="conflictBusy"`。
- 请求失败（非 409）：停止 loading、恢复按钮可用，在说明下方显示 `data-test="note-conflict-error"` 错误提示，状态保持 `conflict`，允许重试或改选另一分支。
- 请求仍返回 409（保留我的版本时服务端又被改）：更新本地持有的服务器 `version` 为最新（若响应带出）后仍停留冲突态并显示错误提示，不自动循环重试。
- 非 busy 时：ESC / 点击遮罩 /「稍后处理」均等价于「稍后处理」——只关闭弹窗，不清草稿、不改状态。
- 自动打开时机：首次进入 `conflict` 状态时自动打开一次；用户「稍后处理」后，同一冲突不再自动弹出，除非用户再次点击顶栏状态或产生新的 409。

### 2.4 移动端

- `:fullscreen="smAndDown"`，卡片 `:rounded="smAndDown ? '0' : 'lg'"`。
- 操作区在窄屏改为纵向堆叠（`flex-direction: column`，按钮 `block`、`min-height: 44px`），视觉顺序从上到下：**保留我的版本 → 加载服务器版本 → 稍后处理**；桌面保持右对齐横向顺序「稍后处理 / 加载服务器版本 / 保留我的版本」。

---

## 3. SPA 路由离开未保存确认对话框

沿用 `AppConfirmDialog.vue` 的视觉（`v-dialog max-width="440"` + `v-card rounded="lg"`，移动端 fullscreen + `rounded="0"`，`v-card-actions` 右对齐）。因需三按钮，建议新增专用组件（如 `components/notes/NoteLeaveDialog.vue`）或为 `AppConfirmDialog` 增加可选第三按钮插槽，二者均须保持相同外框样式。

### 3.1 内容与动作

| 元素 | 文案（中文 / 英文建议） | 规格 |
| --- | --- | --- |
| 标题 | 离开前要保存修改吗？ / Save changes before leaving? | `v-card-title` |
| 说明 | 当前笔记有尚未保存到服务器的正文修改。 / This note has content changes that have not been saved to the server. | `v-card-text` |
| 错误提示（保存失败时） | 保存失败，请重试，或选择放弃修改。 / Saving failed. Try again or discard your changes. | 说明下方 `v-alert variant="tonal" color="error" density="compact"`，`data-test="note-leave-error"` |

桌面端按钮从左到右（右对齐）：

1. **取消**：`variant="text"`，默认文字色，`data-test="note-leave-cancel"`；初始焦点落在此按钮（安全默认）。关闭弹窗后停留在当前页继续编辑。
2. **放弃修改**：`variant="text"`、`color="error"`，`data-test="note-leave-discard"`；明确放弃本地修改（清理未同步草稿）后放行路由。
3. **保存并离开**：`variant="flat"`、`color="primary"`，`data-test="note-leave-save"`；先执行一次保存，成功后才 resolve 路由离开。

### 3.2 保存中 / 失败 / 冲突行为

- **保存中**：点击「保存并离开」后该按钮 `:loading="true"`，其余两按钮 `disabled`，对话框 `:persistent="true"`（禁止 ESC / 遮罩关闭）。保存成功后关闭弹窗并放行导航。`v-card-text` 内在说明段落之后渲染 `data-test="note-leave-busy"` 的 `role="status" aria-live="polite"` 文案行（`leave.saving`：「正在保存… / Saving…」，12px + `--v-style-spacing-2` 上间距），busy 时不渲染错误提示，不影响 `v-card-actions`。
- **保存失败（网络错误 / 5xx）**：停止 loading，保持对话框打开、路由不放行；显示 `data-test="note-leave-error"`；「放弃修改」仍可用（用户可显式选择离开），「保存并离开」可再次点击重试。若失败进入离线队列，关闭后顶栏显示「离线排队」。
- **保存时遇到 409**：关闭离开确认框、不放行路由，转入第 2 节冲突对话框（顶栏同步 `conflict`）；冲突解决后由用户重新触发离开（再次导航时若仍 dirty 重新弹离开确认）。
- **放弃修改**：关闭弹窗、清理本地草稿、放行导航，不触发 PATCH。
- **取消 / ESC（非 busy）**：关闭弹窗，不改状态。
- 若用户已处于 `saved`，路由守卫不弹此框；`saving` 中触发路由切换时不弹三按钮框，而是等待当前保存在途或用「保存并离开」语义处理（实现上建议统一走同一弹窗并进入 loading 态）。

---

## 4. 刷新后恢复提示条

### 4.1 位置选择

**放在 `.notes-editor-scroll` 顶部、`app-inline-error` 与 `article.notes-document` 之前**（即文档头 / 格式栏下方、正文上方），左右宽度与 `.notes-document` 对齐（桌面与正文同宽居中；移动端 `width: calc(100% - 32px)` 与现有 `.notes-document` 规则一致）。

理由：

- 文档头是固定操作区（面包屑、分享、状态、视图切换），格式栏是编辑工具栏，把恢复横幅塞进其中会挤占操作空间并干扰顶栏状态五态。
- 放在滚动区首子元素，刷新后立即出现在首屏可见位置；不设 `position: sticky`，用户开始编辑后可自然滚走，不长期遮挡正文。
- 位于错误提示之前，语义上属于「待处理的上次会话内容」优先于当前请求错误提示。

### 4.2 样式（仅既有 token）

- 外层：**维持自定义 token 容器** `div.note-draft-recovery-banner`，不换 `v-alert`（避免额处覆盖默认内边距、prepend 图标尺寸与 `v-alert__close` 行为）：`display: flex; gap: var(--v-style-spacing-3); align-items: flex-start; padding: var(--v-style-spacing-3); color: rgb(var(--v-theme-on-surface)); background: color-mix(in srgb, rgb(var(--v-theme-info)) 10%, rgb(var(--v-theme-surface))); border: var(--v-style-border-subtle); border-radius: var(--v-style-radius-lg);`，图标 `mdi-content-restore`（`aria-hidden="true"`）。
- 布局：图标 + 文本区（标题 `14px/500` 一行 + 描述 `12px` `rgb(var(--v-theme-on-surface-variant))` + 保存时间 `12px` + 过期提示 `12px/500` `rgb(var(--v-theme-warning))`）+ 操作区。字号与间距保持现状，不引入 `text-caption` / `text-body-2`。
- 文案：
  - 标题：检测到上次未保存的正文 / Unsaved draft found from last session
  - 描述：上次离开前有未同步到服务器的正文修改，可恢复到编辑器继续编辑。 / There were unsynced content changes from before you left. Restore them to continue editing.
  - 保存时间（**必须展示**，`updatedAt` 为有限数字时渲染 `recovery.savedAt`，绝对时间复用 `formatDateTime`）：本地草稿保存于 {time} / Draft saved at {time}
  - 过期提示（仅草稿基于旧版本时渲染 `recovery.conflictHint`）：草稿基于旧版本，服务器上的这篇笔记之后已被更新；恢复后需要选择保留哪一版。 / This draft is based on an older version and the note has changed on the server since then. After restoring, you will choose which version to keep.
- 动作：
  - **恢复正文**：`v-btn size="small" variant="flat" color="primary"`，`data-test="note-draft-recovery-restore"`；点击后把草稿正文回填编辑器，标记 `unsaved` 并开始防抖自动保存，同时关闭横幅。过期草稿时主按钮文案改为「恢复并查看冲突 / Restore and review conflict」（`recovery.restoreWithConflict`），`data-test` 不变。
  - **丢弃草稿**：`v-btn size="small" variant="text" color="error"`，`data-test="note-draft-recovery-discard"`（`recovery.discard`）；删除本地草稿（IndexedDB + localStorage 兜底），保留服务器当前正文，关闭横幅。不设 `aria-label`。
  - **不提供右上角 × 关闭按钮**：横幅非模态，双同义且不可撤销的入口并存不可接受；删除 `note-draft-recovery-close` 与 `recovery.close`。
- 无障碍：根元素 `role="status"` `aria-live="polite"`，新增的保存时间行与过期提示行不单独设 `role`；横幅中的操作按钮可聚焦，焦点顺序为 恢复正文 → 丢弃草稿。
- 若同时存在 `app-inline-error`，横幅排在其上方，间距 `--v-style-spacing-3`。
- 横幅生命周期：不点按钮继续编辑时横幅保留；当自动保存成功且草稿 `content_md` 与已保存正文一致时清理本地草稿并卸载横幅，禁止出现「顶栏已保存但横幅仍提示未保存」的矛盾态。

### 4.3 移动端

- 横幅占满正文可用宽度（左右各 16px 外边距，与移动端正文一致），内边距 `--v-style-spacing-3`。
- 内容允许多行换行；操作区在文字下方单独一行，按钮可横向排布（「恢复正文」主按钮在前），空间不足时 `flex-wrap: wrap`；**无关闭按钮**，不预留右侧空间。
- 不改变文档头高度，不覆盖面包屑与顶栏状态。

---

## 5. 移动端适配汇总

| 元素 | 桌面 | 移动端（`smAndDown`） |
| --- | --- | --- |
| 保存状态 | 五态完整文案 + 图形 | `saved`/`saving` 仅保留图形（文案视觉隐藏但保留读屏，`justSaved` 期间保留对勾图标），其余显示 2 字短文案；不折行、不撑破顶栏 |
| 冲突对话框 | `v-dialog max-width="440"` + `v-card rounded="lg"`，按钮横排右对齐「稍后处理 / 加载服务器版本 / 保留我的版本」 | `:fullscreen="true"` + `rounded="0"` + `scrollable`，按钮纵向全宽堆叠：保留我的版本 → 加载服务器版本 → 稍后处理，按钮高度 ≥44px |
| 离开确认对话框 | 同 `AppConfirmDialog` 尺寸与圆角，三按钮横排右对齐「取消 / 放弃修改 / 保存并离开」 | fullscreen + `rounded="0"`，按钮纵向全宽：保存并离开 → 放弃修改 → 取消 |
| 恢复横幅 | 文档滚动区顶部，与正文同宽，图标 + 文案 + 行内操作 | 同宽（calc(100% - 32px)），操作换行到文案下方，无关闭按钮，可换行不截断 |
| 圆角 | 卡片/对话框一律 `lg`（12px） | 全屏面板一律 `0`；禁止 `xl` 等 |
| 颜色 | 只用 `rgb(var(--v-theme-*))`（success/warning/error/info/primary/on-surface/on-surface-variant/outline） | 同左 |
| 动效 | 仅 `saving` 图标可旋转，遵循 `prefers-reduced-motion` | 同左 |

---

## 6. 交互状态机

```mermaid
stateDiagram-v2
    [*] --> saved: 正常加载完成
    [*] --> unsaved: 恢复本地草稿为未保存

    saved --> unsaved: 用户编辑正文（与 savedSnapshot 不一致）
    unsaved --> saved: 内容回退到已保存基线（无需请求）
    unsaved --> saving: 防抖 1000ms 到期 / 失焦 / 切视图 / 手动保存 / 保存并离开

    saving --> saved: PATCH 成功且保存期间无新编辑
    saving --> unsaved: PATCH 成功但期间有新编辑（重新防抖）
    saving --> unsaved: 不可重试错误（如 4xx 非 409）
    saving --> offline: 网络错误或 5xx（进入退避重试）
    saving --> conflict: 409 版本冲突

    offline --> offline: 用户继续编辑（排队最新正文）
    offline --> saving: 退避重试到期（1s→2s→5s→10s→30s 封顶）
    offline --> conflict: 重试收到 409

    conflict --> conflict: 用户继续编辑（仅本地，不自动保存）
    conflict --> conflict: 关闭冲突对话框（稍后处理，保留状态）
    conflict --> saving: 保留我的版本（用最新 version 重试覆盖）
    conflict --> saved: 加载服务器版本（回填详情并清理本地草稿）
```

说明：

- `saved` 内的「刚保存成功」仅为视觉子态（约 1.5s 的 success 对勾图标反馈），不新增状态名。
- 「恢复正文」横幅动作使 `saved` → `unsaved`（本地正文覆盖为未保存，随后按防抖进入 `saving`）；恢复**过期**草稿直接 `saved` → `conflict`（横幅先给出过期提示，冲突框自动打开一次），不新增中间态。
- `offline` 重试成功 → `saving` 成功后按第一/第二条转移落到 `saved` 或 `unsaved`。
- `conflict` 下禁止防抖自动保存，直至用户选择「保留我的版本」或「加载服务器版本」。

---

## 7. ASCII 线框图（简洁示意）

### 7.1 桌面文档头

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ ☰  全部笔记 / 工作 / 项目   [反链 2] [图谱]  ...  [分享开关] ● 已保存  [编辑|预览] [保存 Ctrl+S] │
└──────────────────────────────────────────────────────────────────────────────┘
  状态五态示意：
  ● 已保存      ◐ 保存中…      ● 未保存      ☁ 离线排队      ⚠ 冲突（可点击）
  success       info/on-sv     warning       warning         error
  (刚保存 1.5s 可短暂换成 ✓ 图标)
```

### 7.2 冲突对话框（桌面）

```text
┌─────────────────────────────────────────────┐
│ 检测到版本冲突                              │
│                                             │
│ 这篇笔记已在其他窗口或设备上更新。你当前编  │
│ 辑的内容尚未覆盖服务器版本。                │
│ 保留我的版本会以当前正文覆盖服务器上的改动。│
│                                             │
│                    [稍后处理] [加载服务器版本] [保留我的版本] │
└─────────────────────────────────────────────┘
         text          outlined error      flat primary
```

### 7.3 路由离开对话框（桌面）

```text
┌─────────────────────────────────────────────┐
│ 离开前要保存修改吗？                        │
│                                             │
│ 当前笔记有尚未保存到服务器的正文修改。      │
│                                             │
│           [取消] [放弃修改] [保存并离开]    │
└─────────────────────────────────────────────┘
           text    text error   flat primary
```

### 7.4 恢复提示条（桌面，位于滚动区顶部）

```text
┌──────────────────────────────────────────────────────────────┐
│ ↺ 检测到上次未保存的正文                                  ×  │
│   上次离开前有未同步到服务器的正文修改，可恢复继续编辑。    │
│                                      [恢复正文] [忽略]       │
└──────────────────────────────────────────────────────────────┘
     info tonal / surface-variant，rounded=lg                primary / text
```

### 7.5 移动端全屏弹窗（冲突 / 离开）

```text
┌───────────────────────┐
│ 标题                  │
│ 说明文案…             │
│ 错误提示（若有）      │
│                       │
│ ┌───────────────────┐ │
│ │ 主操作按钮（全宽）│ │
│ └───────────────────┘ │
│ ┌───────────────────┐ │
│ │ 次操作按钮（全宽）│ │
│ └───────────────────┘ │
│ ┌───────────────────┐ │
│ │ 取消 / 稍后处理   │ │
│ └───────────────────┘ │
└───────────────────────┘
  fullscreen，rounded="0"
```

---

## 8. 编码落地清单

### 8.1 界面元素（均在 `apps/web`）

| 位置 | 变更内容 |
| --- | --- |
| `src/views/NotesView.vue` | ① 保存状态从两态计算改为消费 `useNoteAutosave` 暴露的 `saved / saving / unsaved / offline / conflict` + `justSaved`，按 1.2 映射图形、文案、颜色、`data-state`、`title`、`aria-live`；② 顶栏 `conflict` 状态内嵌可点击地址（`note-save-conflict-open`）；③ 引入冲突对话框、离开确认对话框、恢复提示条组件并挂载在模板根部（弹窗）与 `.notes-editor-scroll` 顶部（横幅）；④ 接入 `onBeforeRouteLeave` 与冲突/恢复处理函数；⑤ 移动端状态短文案与视觉隐藏 CSS。 |
| `src/components/notes/NoteConflictDialog.vue`（建议新增） | 第 2 节规范：`v-dialog` + `v-card rounded="lg"`、`:fullscreen="smAndDown"`、`:rounded="smAndDown ? '0' : 'lg'"`、`:persistent="busy"`、三按钮层级与 data-test、错误提示。 |
| `src/components/notes/NoteLeaveDialog.vue`（建议新增）或扩展 `AppConfirmDialog.vue` | 第 3 节规范：三按钮「保存并离开 / 放弃修改 / 取消」、loading/persistent、错误提示、data-test。 |
| `src/components/notes/NoteDraftRecoveryBanner.vue`（建议新增） | 第 4 节规范：`v-alert` 或 surface-variant 容器、`role="status"` + `aria-live="polite"`、恢复/忽略/关闭按钮与 data-test、移动端换行。 |
| 样式 | 仅用 `--v-theme-*` 与 `--v-style-*` token；圆角 dialog/card `lg`、移动端 `0`；不新增 hex；`saving` 图标旋转加 `@media (prefers-reduced-motion: reduce)` 关闭动画。 |

### 8.2 `data-test` 约定汇总

- 状态：`note-save-status`（保留）、`note-save-conflict-open`
- 冲突框：`note-conflict-dialog`、`note-conflict-keep-mine`、`note-conflict-load-server`、`note-conflict-dismiss`、`note-conflict-error`
- 离开框：`note-leave-dialog`、`note-leave-save`、`note-leave-discard`、`note-leave-cancel`、`note-leave-error`、`note-leave-busy`
- 恢复条：`note-draft-recovery-banner`、`note-draft-recovery-restore`、`note-draft-recovery-discard`

### 8.3 最小 i18n key 结构建议

`apps/web/src/i18n/locales/zh-CN.ts` 与 `en.ts` 同步新增（保留现有 `notes.editor.status.saved/unsaved` 不变）：

```ts
notes: {
  editor: {
    status: {
      // 保留现有
      saved: '已保存',
      unsaved: '未保存',
      // 新增
      saving: '保存中…',
      offline: '离线排队',
      conflict: '冲突',
      short: {
        saved: '已保存',
        saving: '保存中',
        unsaved: '未保存',
        offline: '离线',
        conflict: '冲突',
      },
      reopenConflict: '查看版本冲突',
    },
    autosave: {
      conflict: {
        title: '检测到版本冲突',
        message:
          '这篇笔记已在其他窗口或设备上更新。你当前编辑的内容尚未覆盖服务器版本。',
        hint: '保留我的版本会以当前正文覆盖服务器上的改动。',
        keepMine: '保留我的版本',
        loadServer: '加载服务器版本',
        dismiss: '稍后处理',
        retryFailed: '操作失败，请重试：{message}',
      },
      leave: {
        title: '离开前要保存修改吗？',
        message: '当前笔记有尚未保存到服务器的正文修改。',
        saveAndLeave: '保存并离开',
        discard: '放弃修改',
        cancel: '取消',
        saving: '正在保存…',
        saveFailed: '保存失败，请重试，或选择放弃修改。',
      },
      recovery: {
        title: '检测到上次未保存的正文',
        description: '上次离开前有未同步到服务器的正文修改，可恢复到编辑器继续编辑。',
        savedAt: '本地草稿保存于 {time}',
        conflictHint: '草稿基于旧版本，服务器上的这篇笔记之后已被更新；恢复后需要选择保留哪一版。',
        restore: '恢复正文',
        restoreWithConflict: '恢复并查看冲突',
        discard: '丢弃草稿',
      },
    },
  },
}
```

英文（`en.ts`）对应建议：

- `status`: `saving: 'Saving…'`, `offline: 'Queued offline'`, `conflict: 'Conflict'`, `short: { saved: 'Saved', saving: 'Saving', unsaved: 'Unsaved', offline: 'Offline', conflict: 'Conflict' }`, `reopenConflict: 'View version conflict'`
- `autosave.conflict`: `title: 'Version conflict detected'`, `message: 'This note was updated in another window or on another device. Your current edits have not overwritten the server version.'`, `hint: 'Keeping my version will overwrite the changes on the server.'`, `keepMine: 'Keep my version'`, `loadServer: 'Load server version'`, `dismiss: 'Decide later'`, `retryFailed: 'The operation failed. Try again: {message}'`
- `autosave.leave`: `title: 'Save changes before leaving?'`, `message: 'This note has content changes that have not been saved to the server.'`, `saveAndLeave: 'Save and leave'`, `discard: 'Discard changes'`, `cancel: 'Cancel'`, `saving: 'Saving…'`, `saveFailed: 'Saving failed. Try again or discard your changes.'`
- `autosave.recovery`: `title: 'Unsaved draft found from last session'`, `description: 'There were unsynced content changes from before you left. Restore them to continue editing.'`, `savedAt: 'Draft saved at {time}'`, `conflictHint: 'This draft is based on an older version and the note has changed on the server since then. After restoring, you will choose which version to keep.'`, `restore: 'Restore content'`, `restoreWithConflict: 'Restore and review conflict'`, `discard: 'Discard draft'``

### 8.4 验收自检（设计侧）

- [ ] 五态文案、颜色 token、图标/圆点、动效与 `data-state` 全部落位；`saved` 与 `unsaved` 仍分别含「已保存」「未保存」子串。
- [ ] 所有弹窗桌面圆角 `lg`、移动端全屏 `0`，颜色只用 `--v-theme-*`，无新增 hex/圆角档。
- [ ] 冲突框两动作 + 稍后处理、离开框三按钮、恢复条两动作 + 关闭均有明确层级、loading/禁用与错误提示。
- [ ] `role="status"` / `aria-live="polite"`、`aria-busy`、图标 `aria-hidden`、`prefers-reduced-motion` 均有覆盖。
- [ ] `data-test` 与 i18n key 在 zh-CN / en 双语同步补齐，现有 `note-save-status` 用例不被破坏。
- [ ] `justSaved` 无动效且输出 `data-just-saved`；离开框保存中有可见文案与 `note-leave-busy`。
- [ ] 过期草稿在横幅上有提示行与「恢复并查看冲突」主按钮，恢复后直接进入冲突框。
- [ ] 恢复横幅无关闭按钮，次动作为「丢弃草稿」并同步展示本地草稿保存时间。
