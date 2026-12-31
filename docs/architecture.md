# 架构与关键约定

daily-suite 是前后端分离架构的家庭自用工具合集（Monorepo），首发功能包括便签、日历、待办与富文本笔记。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 后端 | Python 3.12 · Django 6 · DRF · simplejwt · Celery · PostgreSQL 19 · Redis（uv 管理） |
| 前端 | Vue 3 · TypeScript · Vite · Vuetify · Pinia · Vue Router（pnpm workspace） |
| 部署 | Docker Compose（双编排）· nginx · Cloudflare Tunnel · Caddy（内网 DNS-01 证书） |
| 质量 | ruff · mypy · pytest（100% 覆盖）· deptry · eslint · stylelint · vue-tsc · vitest |

## 目录结构

```text
daily-suite/
├── apps/
│   ├── backend/              # Django 项目（uv 管理：pyproject.toml + uv.lock）
│   └── web/                  # 用户级前端（pnpm workspace 成员）
├── docker/                   # backend.Dockerfile / caddy.Dockerfile / nginx.conf / Caddyfile（nginx 用官方镜像）
├── .github/                  # CI workflows（backend / frontend / report / security）
├── docker-compose.infra.yml  # 基础设施编排：postgres / redis
├── docker-compose.yml        # 应用编排：backend / celery / nginx + caddy / cloudflared（profile 控制）
├── pnpm-workspace.yaml       # pnpm workspace 清单（apps/*）
├── package.json / pnpm-lock.yaml
├── AGENTS.md                 # AI 编码代理指引
├── CONTRIBUTING.md           # 贡献指南
└── README.md
```

关键路径：

- 后端业务代码按功能域拆为 `apps/backend` 下的多个 app：`core`（共享基类/排序/行锁/OpenAPI 工厂）、`tags`、`stickynotes`、`todos`、`events`、`notes`、`plugins`、`dashboard`（首页聚合与全局搜索）；项目配置在 `apps/backend/config/`（settings 拆为 `base`/`dev`/`prod`/`test`/`e2e`）。
- 前端代码在 `apps/web/src/`。
- 部署编排与镜像在 `docker/`、`docker-compose*.yml`。

## 关键架构约定（改动时必须遵守）

### 配置

- settings 拆为 `config/settings/{base,dev,prod,test,e2e}.py`，用 `DJANGO_SETTINGS_MODULE` 切换。
- 必需配置用 `os.environ[...]` 读取，缺失即崩，不写默认值兜底。

### 认证

- Access Token 只放前端内存；Refresh Token 走 `httpOnly + Secure + SameSite=Lax` Cookie（配置在 `SIMPLE_JWT` 的自定义键，由 `config/auth_cookies.py` 读取）。
- 登录／刷新／登出视图刻意设置 `authentication_classes = ()`，靠 Cookie 工作，不要给它们加 JWT 认证类。

### 跨域

- 生产 nginx 同源（`/` 出 dist、`/api/` 反代 backend），不引入 `django-cors-headers`。
- 开发用 Vite proxy（`/api` 代理到 `127.0.0.1:8000`）。

### 数据库

- 开发与生产统一使用 PostgreSQL（`postgres:19-alpine` + `pg_trgm`），SQLite 仅用于临时脚本。
- `pg_trgm` 由 `docker/init/01_extensions.sql` 在首次初始化时启用，是中文／模糊检索的基础。

### 富文本图片

- 本地 `MEDIA_ROOT` 卷 + nginx `X-Accel-Redirect`（`/protected-media/` 内联 alias）。

### 笔记公开分享与共享引用

- **可见性模型**：笔记默认仅自己可见；`Note.is_public` 与 `Folder.is_public` 可通过各自 PATCH 接口切换（仅 owner 可写）。文件夹公开为递归语义：某笔记对他人可见 ⇔ 自身 `is_public` 为真，或其所属文件夹、任意祖先文件夹 `is_public` 为真；可见性在每次读取时实时判定，不落快照，取消公开、移动、删除立即生效（父链异常环按未公开处理）。
- **共享范围与权限**：仅同一实例内已登录用户可只读查看公开笔记，匿名/未登录不可见；公开笔记只允许只读与「复制为我的笔记」，不可直接编辑。共享列表包含自己公开的笔记（用于展示「我的」标记），共享索引排除当前用户自己的笔记；owner 仍可走共享详情路径读取自己的笔记。公开文件夹下笔记的抬头按有效可见性显示为「已公开（继承）」且禁用单独切换，不提供笔记级私有覆盖。
- **共享接口**：
  - `GET /api/notes/shared/`：分页列出对当前用户可见的公开笔记（含自己公开的笔记，不含任何人的私有笔记），支持 `search`（标题/`content_text`）、`author`（`username`）、`title` 筛选；列表不返回 `content_md`/`folder_id`/`position`。
  - `GET /api/notes/shared/<id>/`：共享只读详情，额外返回 `content_md`、按作者配置解析的 `resolved_plugins` 与按作者样式绑定解析的 `resolved_styles`（仅 CSS 字符串数组，不暴露样式模板 id/name），不暴露作者 `folder_id`/`position`。
  - `POST /api/notes/shared/<id>/copy/`：复制其他用户公开可见的笔记为当前用户笔记（自己的笔记与不可见记录返回 404），`content_md` 原文复制并重算 `content_text`/`position`，可校验可选 `folder_id` 仅属于自己的文件夹；源笔记按作者解析出的生效样式以 `<style>` 块追加到副本正文末尾，交由复制的用户自行决定如何处理，不改动当前用户的样式模板与绑定。
  - `GET /api/notes/shared/index/`：返回对当前用户可见的公开笔记精简数组 `{id, username, title}`，不含正文、不含自己与私有笔记；前端 `sharedIndex` 用它解析跨用户引用，自己的标题索引由 `notesStore.titleIndex` 提供。
  - `GET /api/notes/shared/folders/`：返回对当前用户可见的公开笔记路径精简数组 `{id, title, username, folder_path}`，不含正文、不含自己；`folder_path` 为从根到所属文件夹的名称数组，根目录笔记为空数组，文件夹链没有公开文件夹（或异常环、文件夹缺失）时为 `null`，不泄露私有文件夹名；前端 `sharedPathIndex` 用它解析 `[[@用户名/文件夹/标题]]`。
  - `GET /api/notes/shared/authors/`：共享目录用户层，不分页返回存在公开笔记的作者摘要 `{id, username, note_count}`（含当前用户自己的公开笔记），供目录树「我的」标记与计数使用。
  - `GET /api/notes/shared/authors/<username>/folders/`：共享目录文件夹层，分页返回该作者公开笔记公开路径汇总出的文件夹节点 `{path, note_count}`；根目录笔记与没有公开文件夹链的笔记归入未分组桶（`path` 为 `null`，固定排最后），不泄露私有文件夹名；用户名不存在返回 404。
  - `GET /api/notes/shared/authors/<username>/notes/?folder=...`：共享目录笔记层，分页返回某节点下的笔记轻量行（含 `folder_path`）；`folder` 取 `ungrouped` 表示未分组桶，或为 JSON 字符串数组形式的公开文件夹路径；缺省或非法返回 400，用户名不存在返回 404。
  - 共享接口复用全局 `IsAuthenticated`，匿名/未登录返回 401；不引入匿名分享入口。
- **当前用户信息**：`GET /api/auth/me/` 返回 `{id, username}`；前端 `auth.me`/`fetchMe` 在登录或 Cookie 恢复会话后拉取，失败静默降级为 `null`，不阻断登录与刷新。

### 笔记 HTML 样式插件与渲染安全

- **能力边界**：`html_style` 插件默认关闭，开启后在受控 class 结构化 HTML（`div`/`span`/`section` + 白名单 class）之外，支持笔记内 `<style>` 受限 CSS。
- **CSS 黑名单净化**：`apps/web/src/components/notes/extensions/noteCss.ts` 基于 `css-tree` 解析并剔除会发起资源请求的 `url()`/`image-set()`/`@import`/`@font-face`、会浮出文档流的 `position: fixed`/`absolute`、自定义属性与 `behavior` 类旧式主动内容；无法解析或含 `Raw` 片段的 CSS 按失效关闭整段丢弃。
- **作用域隔离**：预览正文由 `NotePreview.vue` 渲染进 host 的 Shadow DOM；每篇笔记（顶层与每条 L2 嵌入）分配独立 `data-note-scope`，净化 CSS 以 `@scope (...) to ([data-note-scope])` 包裹，互不串扰。样式隔离只解决选择器作用域，`url()` 网络请求与 `position: fixed` 仍靠黑名单拦截。
- **安全边界与后端分工**：后端 `notes/services/markdown.py` 的 `nh3` 清洗仅用于生成搜索索引 `content_text`，`content_md` 原样落库返回；正文渲染安全完全由前端渲染层（DOMPurify + CSS 黑名单 + Shadow DOM）负责。

### 笔记样式模板与作用域绑定

- **数据模型**：`NoteStyle`（`owner` 归属当前用户，`name` 同用户唯一，`css` 原样落库不校验）与 `NoteStyleBinding`（`scope_type` 取 `user`/`folder`/`note`，`scope_id` 在 `user` 作用域为空，同一作用域同一份样式仅绑定一次、允许同一作用域绑定多份）由独立绑定表承载；删除样式模板随 `CASCADE` 清理绑定，删除文件夹/笔记时同步清理对应作用域绑定。
- **接口**：`/api/note-styles/` 提供模板 CRUD 与 `POST /api/note-styles/<id>/global-bind/`（`{bound: bool}`，幂等增删该样式的 `user` 作用域绑定，可同时绑定多份）；`Note`/`Folder` 的 `style_ids`（可写整数数组）以完整快照覆盖该对象作用域绑定，`[]` 表示清空，指向他人样式返回 400 并定位到 `style_ids`；笔记详情返回 `resolved_styles`（`NoteStyle` 数组），共享详情返回作者解析结果的 CSS 字符串数组。
- **就近覆盖解析**：`notes/services/style.py` 的 `resolve_note_styles(user, note)` 按「笔记自身绑定（可多份）→ 沿父链最近的已绑定祖先文件夹（该层绑定样式，可多份）→ 用户全局绑定（可多份）→ 空」解析；父链环与缺失文件夹兜底；同一层级多份样式按固定顺序全部生效叠加。
- **入口与前端**：文件夹/笔记右键菜单只保留「样式设置」（`style-folder`/`style-note` 事件），原 `PluginConfigPanel` 的文件夹/笔记插件对话框移除，仅保留顶栏 `mdi-tune-variant` 用户级插件入口（后端 folder/note 作用域 PluginConfig API 保留给未来管理员页面）；样式设计子页面 `/notes/styles`（`NoteStylesView.vue`，meta `wideContent: true`）负责模板列表 CRUD、CSS 编辑（CodeMirror + `@codemirror/lang-css` 语法高亮与属性补全，撤销/重做走 CodeMirror history，支持复制）、每份样式的独立「全局绑定」开关；编辑区容器宽 ≥ 720px 时左右分屏（编辑器 ｜ 实时预览），桌面预览开关默认开启、可关闭为编辑器整行并持久化 `daily-suite.note-styles.preview-visible`，容器宽 < 720px 退化为单栏「编辑/预览」分段切换；实时预览复用 `NotePreview`，以内置示例 Markdown 为宿主（仅开启 `html_style` 插件），原始草稿 CSS 经 `sanitizeNoteCss` + `buildScopedNoteCss` 注入并 300ms 防抖，预览状态区分空 CSS / 净化为空 / 正常；**保存与编辑保护**：`useStyleAutosave` 对名称 + CSS 做 1s 防抖自动保存（新建样式名称非空后自动 POST，无版本冲突态），工具栏左簇为状态簇（idle / 未保存 / 保存中 / 已保存 / 离线排队 / 保存失败+重试），右簇为「保存」主按钮（`variant="flat" color="primary"`，与 `Ctrl/Cmd+S` 共用同一禁用 guard 并立即 flush，手动成功/失败弹一次 snackbar）与「删除」按钮（`color="error" variant="text"`，作用于当前选中样式，新建占位态/保存中/确认中禁用，自带确认弹窗；样式页不提供重置按钮），离开路由、切换样式、新建样式均走 `EditorLeaveDialog` 三选弹窗（取消 / 放弃修改 / 保存并…，名称为空时禁用保存并显示原因），并以 `beforeunload` 兜底；`StylePickerDialog.vue` 提供本层多选勾选、应用/清除（PATCH `style_ids`）、跳转样式设计页，上层生效样式以只读禁选行展示并标注「继承自全局」/「继承自文件夹「X」」，本层有绑定时标记「已被本层覆盖（只读）」。
- **树行标记与预览注入**：树行只显示当前层级自身启用的状态，不显示样式名/份数/继承——文件夹行 `style_ids` 非空显示实心样式图标并保留自身公开图标，笔记行同时支持自身公开图标（`mdi-earth`）与样式图标（标题 → 公开图标 → 样式图标），`NotesBrowser` 头部常驻样式设计页入口按钮（`data-test="browser-styles-entry"`，无全局绑定用描边 `mdi-palette-outline` 与中性色，存在全局绑定时切为填充 `mdi-palette` + `primary` 并在 tooltip 显示份数，点击直达 `/notes/styles`）；预览由 `NotePreview.vue` 把 `resolvedStyleCssList` 逐条经 `sanitizeNoteCss` + `buildScopedNoteCss` 注入 Shadow DOM 并以 `data-bound-style` 标记，更新时先移除旧标记；`NotesView.vue` 传入当前笔记详情 `resolved_styles`，`SharedNoteDetailView.vue` 传入共享详情作者 `resolved_styles`。
- **共享笔记工作区**：共享页采用与笔记页一致的双栏结构（左目录树 + 右正文详情，子路由 `/notes/shared` 与嵌套子路由 `/notes/shared/:id`，两者 meta 均为 `wideContent: true`），不再出现在全局侧栏/底部导航；两页共用 `components/notes/NotesViewSwitch.vue` 分段按钮切换（`role="group"` + `aria-label`，激活段 `aria-current="page"`，笔记页 `width="fill"` 等分侧栏剩余宽、共享页 `width="hug"` 且两段等宽），不再单独提供返回按钮，共享页标题改为视觉隐藏的 `h1` 保留地标；顶栏内置分段切换、作者计数、单搜索框与刷新，图区 `calc(100dvh - 96px)` / `min-height: 580px`（移动端 `calc(100dvh - 136px)`、`rounded="0"`，顶栏 `height: auto` 折成两行且搜索框独占第二行，视口 ≤359px 隐藏作者计数）。目录树只读，按「用户 → 文件夹（含未分组桶）→ 笔记」三层懒加载（`stores/sharedNotes.ts` 按节点缓存子项与分页游标，`SharedNotesBrowser.vue` 节点级 loading/error/empty/加载更多/已全部收起），展开后缓存不重发，刷新清空节点缓存并按展开态重取；移动端树优先，选中后详情滑入整屏并提供返回目录与底部操作栏。单搜索框语法由 `utils/sharedSearch.ts` 完整解析：`@用户名` 作者精确匹配、`#标题` 标题模糊匹配（引号短语支持含空格标题）、裸词合并为默认搜索（匹配标题与正文），`@` 与 `#` 按 AND 组合，多个同类符号只取首个并轻量提示，支持反斜杠转义与中文引号，未闭合引号/空条件/重复条件按优先级提示；条件非空即切换为服务端筛选的搜索结果模式（`listShared` 按用户分组 + 底部单一加载更多），清空后回到懒加载树并保留展开态；解析本地同步完成，300ms 防抖后才发请求。

### 笔记互链语法（L1–L4）

- **统一解析约定**：`!` 在 `[[` 外表示嵌入；`|` 取最末一个分别名；`#` 取首个分锚点（锚点文本可按标题精确匹配，跳转后滚动到首个匹配，不区分 h1–h6；同名小节可用末尾 `#N` 取第 N 个，如 `[[标题#小节#2]]`，完整文本优先、未命中再按序号回退）；`^` 在锚点之前按末尾未转义的 `^` + 受限块 ID（`[A-Za-z0-9_-]+`）拆分块引用，`\^` 在标题中还原为字面量；`@` 仅允许出现在开头定位作者，按首个 `/` 拆分 `username` 与标题；路径形式的 `/` 保留在标题中，解析层优先按完整标题命中，未命中才逐层拆成文件夹路径 + 标题尝试，保证既有含 `/` 标题语义不被破坏。
- **L1 链接**：`[[标题]]`、`[[标题|别名]]`、`[[标题#小节]]`（含 `#N` 序号与别名组合）、`[[@用户名/标题]]`（含别名/锚点组合）。`[[标题]]` 只解析自己的笔记；跨用户引用按 `username` 精确匹配公开笔记（大小写敏感），零命中失效、多命中歧义选择器、`[[@当前用户名/标题]]` 按自己的链接解析。共享详情页非 owner 的 `[[标题]]` 一律按失效渲染；图谱（`NotesGraphView`）仍只渲染自己的笔记，全局搜索不纳入他人公开笔记；导出保留原文引用不展开。
- **L2 嵌入**：`![[标题]]` / `![[@用户名/标题]]`（含别名、锚点）。自己的目标从列表缓存同步渲染；公开目标经共享详情异步加载并按主键缓存、并发去重，加载态/失败重试/不可见降级；自嵌入、循环引用按路径集合检测，嵌套深度上限 3，超限降级为链接提示；带锚点时仅嵌入目标笔记中匹配标题的小节（带 `#N` 时仅嵌入第 N 个同名小节，找不到回退全文）。嵌入块为只读卡片，隐藏块标记文本，内部链接仍可点击；导出与搜索索引不递归展开目标正文。
- **L3 块引用**：`[[标题^块]]`（含跨用户、别名、锚点组合，例如 `[[标题^blk#小节|别名]]`，锚点同样支持 `#N` 序号）。目标 Markdown 在段落/列表行尾以空白分隔写 `^id`、代码块最后一条非空行写 `^id`；预览剥离标记文本并保留不可见定位节点，跳转通过 `?block=` 滚动到目标块并短暂高亮（尊重 `prefers-reduced-motion`）。自己笔记按本地正文校验块 ID，公开笔记在缓存内容可用时校验、否则乐观放行并在目标页定位；块缺失按失效、重复按歧义样式降级。
- **L4 路径**：`[[文件夹/标题]]` 与 `[[@用户名/文件夹/标题]]`。自己的路径索引由 `notesStore.folders` + 笔记本地构建；公开路径来自 `GET /api/notes/shared/folders/`，仅暴露有公开文件夹链的路径（根目录 `[]`、私有路径 `null`）；路径无法命中时沿用 L1 失效口径。
- **一致性与实现位置**：后端 `apps/backend/notes/services/wikilinks.py` 与前端 `apps/web/src/utils/noteGraph.ts` 保持同一解析口径；路径回退/小节提取在 `apps/web/src/utils/noteResolution.ts`，块标记识别与计数在 `apps/web/src/utils/noteBlocks.ts`，预览渲染在 `apps/web/src/components/notes/extensions/wikilink.ts` 与 `blockMarkers.ts`，嵌入水合、循环/深度防护与点击事件在 `NotePreview.vue`，块定位高亮在 `usePreviewNavigation.ts` / `NotesView.vue` / `SharedNoteDetailView.vue`；插入语法拼装在 `apps/web/src/components/notes/noteLinkSyntax.ts`，选择器为 `InsertNoteLinkDialog.vue`。
- **插入笔记链接**：编辑器格式工具栏提供「插入笔记链接」选择器，分区展示自己的笔记与公开笔记，支持公开搜索防抖/错误重试、别名/锚点/文件夹路径/块 ID 输入预览、嵌入开关与非法输入轻量校验、选区替换及光标归还；公开分区直连 `listShared`，不复用共享页 store 状态；按 `![[@用户名/文件夹/标题^块#锚点|别名]]` 顺序拼装；同名小节逐条联想并可用 `#N` 序号选择第 N 个。
- **一期边界更新**：笔记分享一期后端零改动；二期起引入 `Note.is_public` / `Folder.is_public`、共享只读/复制接口、`/api/auth/me/` 与跨用户 wiki 引用解析；L2–L4 新增共享路径索引接口，其余仍复用现有共享详情与标题索引。

### HTTPS

- `SECURE_SSL_REDIRECT=true`（当前）。
- HSTS 默认关闭子域覆盖与 preload（`SECURE_HSTS_INCLUDE_SUBDOMAINS`／`PRELOAD` 可由环境变量控制）。
- 公网走 Cloudflare Tunnel（cloudflared），内网走 Caddy DNS-01（自建镜像），两层都反代 `nginx:80`。

### admin 静态

- DEBUG 下由 Django 托管，不引入 collectstatic／whitenoise（后台后续重写）。

## 易踩的坑

- **Caddy 官方镜像不含 `dns.providers.cloudflare`**，必须用 `docker/caddy.Dockerfile`（xcaddy `--with caddy-dns/cloudflare`）自建，不要改回官方镜像。
- **重建 backend 后 nginx 会 502**：nginx upstream 使用启动时解析的静态 IP，执行一次 `docker compose ... restart nginx` 即可。
- **开启 `SECURE_SSL_REDIRECT` 后探活会被 301**：backend／nginx 健康检查必须带 `X-Forwarded-Proto: https` 头；nginx `geo` 已信任 `127.0.0.1/32`。改探活时不要丢掉这个头。
- **postgres 18+ 的 PGDATA 在 `/var/lib/postgresql/<major>/docker`**，命名卷要挂父目录 `/var/lib/postgresql`，否则数据会写入匿名卷。
- **Django 6.0 + django-celery-beat 2.9 是刻意降级**（beat 2.1.0 与 Celery 5.7 的 zoneinfo 不兼容）。升级前先看 `apps/backend/pyproject.toml` 顶部 TODO 与 celery 仓库 issue #1079。
- **登录端点必须带尾斜杠** `/api/auth/login/`，不带会 301，浏览器把 POST 降级为 GET，得到 405。
- **对话框与卡片圆角必须统一**：使用 `rounded="lg"`，移动端全屏面板使用 `'0'`，禁止 `rounded="xl"` 等过大圆角。详见 [质量门禁](quality-gates.md)。
- **`pnpm` 需在 `PATH`**（本机 WSL 若未安装，参考 `.vscode/tasks.json` 里的绝对路径）；安装必须 `--frozen-lockfile`。

## 相关文档

- 本地开发：[快速开始与本地开发](getting-started.md)
- 部署：[容器部署](deployment.md)
- 门禁：[质量门禁](quality-gates.md)
- 流水线：[CI/CD 流水线](ci-cd.md)
