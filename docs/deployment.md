# 容器部署

本文描述仓库内两份 Compose 编排提供的部署能力，以及 `.env` 的每一项配置。

> ⚠️ 两份 compose 文件均为**本地开发专用配置**（文件头已注明）；实际部署将采用另一套独立配置。

相关文档：[快速开始与本地开发](getting-started.md) ｜ [架构与关键约定](architecture.md) ｜ [CI/CD 流水线](ci-cd.md)

## 1. 服务总览

| 编排文件 | 服务 | 作用 |
| --- | --- | --- |
| `docker-compose.infra.yml` | `postgres` | `postgres:19-alpine`，仅绑定回环 `127.0.0.1:5432`，并创建共享网络 `home-toolkit-net` |
| `docker-compose.infra.yml` | `redis` | `redis:8.10-alpine`，AOF 持久化 + 密码认证，仅绑定回环 `127.0.0.1:6379` |
| `docker-compose.yml` | `migrate` | 一次性任务，`manage.py migrate --noinput`，先于 backend／celery 完成建表 |
| `docker-compose.yml` | `backend` | gunicorn + uvicorn worker，监听容器内 8000，只对共享网络暴露 |
| `docker-compose.yml` | `celery-worker` | 异步任务进程（日历提醒等），复用 backend 镜像，仅覆盖 command |
| `docker-compose.yml` | `celery-beat` | 定时调度，调度表存数据库（django-celery-beat），单副本 |
| `docker-compose.yml` | `nginx` | 唯一对外入口：静态资源 + 反向代理，宿主仅绑定 `127.0.0.1:8080:80` |
| `docker-compose.yml` | `caddy` | `profiles: ["tls"]`，内网 HTTPS 入口（宿主 443） |
| `docker-compose.yml` | `cloudflared` | `profiles: ["tunnel"]`，Cloudflare Tunnel 出站连接，不发布端口 |

镜像：

- `docker/backend.Dockerfile` → `home-toolkit-backend:dev`（多阶段、非 root、`uv.lock` 锁版本）。
- `nginx` 使用官方 `nginx:1.31-alpine`，`docker/nginx.conf` 与 `apps/web/dist` 以只读挂载提供；dist 由发布流程（或本地 `pnpm build`）预先生成，目录不存在时站点为空。
- `docker/caddy.Dockerfile` → `home-toolkit-caddy:dev`（官方 builder 镜像里编译 DNS provider 插件）。

构建上下文均为仓库根目录，Dockerfile 内 `COPY` 路径以此为准。

## 2. `.env` 配置

先复制模板：

```bash
cp .env.example .env
```

模板只允许占位符／空值，禁止写入真实密钥。

### Django

| 变量 | 说明 |
| --- | --- |
| `DJANGO_SECRET_KEY` | 密钥。生成方式：`python -c 'import secrets; print(secrets.token_urlsafe(64))'` |
| `DJANGO_DEBUG` | 生产环境必须为 `false` |
| `DJANGO_ALLOWED_HOSTS` | 逗号分隔的主机名，例如 `localhost,127.0.0.1,app.example.com`。公网经 cloudflared／内网经 Caddy 回源后，Host 头仍是应用域名，因此启用 HTTPS 入口时必须把该域名列进来，否则 Django 返回 400 Bad Request |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | 逗号分隔的可信来源，例如 `https://app.example.com,http://localhost:5173`。**必须带 scheme**（`https://` 或 `http://`），只写域名会被 Django 忽略 |
| `DJANGO_SECURE_SSL_REDIRECT` | 全站强制 HTTPS 跳转。本地开发如需 http 调试保持 `false`；依赖上游透传 `X-Forwarded-Proto: https`（Caddy／cloudflared 已满足），开启后容器内健康探针也需带该头，否则会被 301 到 https 而探活失败 |

### 公网访问与 HTTPS（profiles：tls／tunnel）

以下三项留空时，caddy／cloudflared 均处于默认未启动状态，不影响本地开发。

| 变量 | 说明 |
| --- | --- |
| `APP_DOMAIN` | Caddy 签发证书与 `ALLOWED_HOSTS` 使用的应用域名（单域名，不要带 scheme 或路径），例如 `app.example.com`，该域名需已托管在 Cloudflare |
| `CF_API_TOKEN` | Cloudflare API Token，供 Caddy 走 DNS-01 签发／续期证书。在 CF 后台创建自定义 Token，权限 `Zone.DNS Edit`，Zone Resources 限定到该域名所在的单个 zone |
| `CF_TUNNEL_TOKEN` | Cloudflare Tunnel 的 tunnel token，从 CF 后台 Zero Trust → Networks → Tunnels 的隧道详情页复制（形如 `eyJ...` 的长串），cloudflared 用它建立出站连接 |

### 认证 / JWT

| 变量 | 说明 |
| --- | --- |
| `DJANGO_AUTH_COOKIE_SECURE` | **可选**，默认注释掉。Refresh Token 通过 `httpOnly + Secure + SameSite=Lax` Cookie 下发；仅本地 http 联调（如 `http://127.0.0.1:5173`）需要显式设为 `false`。注释掉时 dev 配置按 `DJANGO_DEBUG` 自动推导（`DEBUG=true` 则为 `false`），生产配置恒为 `true`，不受该变量影响 |

### PostgreSQL

| 变量 | 说明 |
| --- | --- |
| `POSTGRES_DB` | 数据库名，`infra` 编排中为必填（`${POSTGRES_DB:?...}`，缺失即报错） |
| `POSTGRES_USER` | 数据库用户，必填 |
| `POSTGRES_PASSWORD` | 数据库口令，必填 |
| `POSTGRES_HOST` | 数据库主机；后端在 compose 网络内时填服务名 `postgres`，本地直接跑后端时填 `127.0.0.1` |
| `POSTGRES_PORT` | 端口，默认 `5432` |

### Redis

| 变量 | 说明 |
| --- | --- |
| `REDIS_PASSWORD` | Redis 密码，`infra` 编排中为必填。生成方式：`python -c 'import secrets; print(secrets.token_urlsafe(24))'` |
| `REDIS_URL` | 连接串，带密码形式：`redis://:<REDIS_PASSWORD>@redis:6379/0` |

### 最小可启动的 `.env` 示例

仅用于本机回环调试（nginx 的 `127.0.0.1:8080`），所有值都是占位符，请自行替换：

```dotenv
# ---------- Django ----------
DJANGO_SECRET_KEY=<用 secrets.token_urlsafe(64) 生成>
DJANGO_DEBUG=false
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1
DJANGO_CSRF_TRUSTED_ORIGINS=http://localhost:8080
DJANGO_SECURE_SSL_REDIRECT=false

# ---------- 公网访问与 HTTPS（留空即不启用对应 profile）----------
APP_DOMAIN=
CF_API_TOKEN=
CF_TUNNEL_TOKEN=

# ---------- PostgreSQL ----------
POSTGRES_DB=daily_suite
POSTGRES_USER=daily_suite
POSTGRES_PASSWORD=<强口令>
POSTGRES_HOST=postgres
POSTGRES_PORT=5432

# ---------- Redis ----------
REDIS_PASSWORD=<用 secrets.token_urlsafe(24) 生成>
REDIS_URL=redis://:<与上面相同的 REDIS_PASSWORD>@redis:6379/0
```

## 3. 双编排合并

基础设施与应用以「合并启动、独立销毁」协作。**必须把两个文件合并成同一个 compose project**，跨文件的 `depends_on` 与健康检查条件才会生效：

```bash
# 启动
docker compose -f docker-compose.infra.yml -f docker-compose.yml up -d

# 校验配置（无实际启动）
docker compose -f docker-compose.infra.yml -f docker-compose.yml config -q
```

注意事项：

- 只解析 `docker-compose.yml`（不带 `-f docker-compose.infra.yml`）会因 `postgres`／`redis` 未定义而报 “depends on undefined service”。这是刻意取舍：跨服务健康依赖必须显式声明，不靠 `sleep` 或容器启动顺序碰运气。
- 应用运行期间**不要单独停 infra**：

```bash
docker compose -f docker-compose.infra.yml down      # 保留卷
docker compose -f docker-compose.infra.yml down -v   # 连卷一起删
```

- 单独启动基础设施：

```bash
docker compose -f docker-compose.infra.yml up -d
```

## 4. 三种部署形态

### ① 仅回环调试（默认）

不启用任何 profile。nginx 只把 `127.0.0.1:8080` 映射到容器 80，公网与局域网都无法直连明文入口：

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml up -d
```

浏览器访问 `http://localhost:8080`。该形态依赖 `.env` 中 `DJANGO_SECURE_SSL_REDIRECT=false`。

### ② 公网 Cloudflare Tunnel（`--profile tunnel`）

cloudflared 只建立**出站连接**，不发布任何端口：源站不暴露 80／443，无需公网 IP 或端口映射。TLS 在 Cloudflare 边缘终止，cloudflared 回源 `nginx:80` 为明文 HTTP，因此 CF 侧需下发 `X-Forwarded-Proto: https`，nginx 的 geo／map 才会采信。

启用前提：

1. `.env` 填 `CF_TUNNEL_TOKEN`（CF 后台 Zero Trust → Tunnels 详情页复制）。
2. Tunnel 的 Public Hostname 指向 `http://nginx:80`。

启动：

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml \
  --profile tunnel up -d cloudflared
```

`cloudflared` 使用 `TUNNEL_TOKEN` 环境变量传 token（`tunnel run` 未给 `--token` 时即从此变量读取），token 不进入 argv，`ps`／`docker inspect` 的 Cmd 字段不会泄露它。

### ③ 内网 HTTPS（`--profile tls`）

Refresh Token 使用 `httpOnly + Secure` Cookie，内网纯 http 下浏览器不会回传该 Cookie，因此内网也必须能访问 `https://<域名>`。

为什么不用 nginx 直接 listen 443：DNS-01 需要 cloudflare provider 插件，官方 nginx 镜像没有；Caddy 只需在官方 builder 镜像里用 xcaddy 编译一行即可获得该插件，且自带自动续期与热加载。nginx 保持 `listen 80` 不动，Caddy 与 cloudflared 都反代 `nginx:80`，真实协议由 `nginx.conf` 的 geo／map 判定。

启用前提（缺任一项容器会启动失败，故不放进默认 profile）：

1. `.env` 填 `APP_DOMAIN`（单域名，如 `app.example.com`，DNS 已在 Cloudflare 托管）。
2. `.env` 填 `CF_API_TOKEN`（权限 `Zone.DNS Edit`，作用域限定该 zone）。
3. 宿主 443 空闲；若已被占用，改为 `"8443:443"` 并让内网客户端走 `:8443`。

启动：

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml \
  --profile tls up -d caddy
```

补充说明：

- caddy 服务不做 `env_file` 全量注入，只注入 `APP_DOMAIN`、`CF_API_TOKEN`，以及可选的 `CADDY_HTTPS_PROXY`（`HTTPS_PROXY`）——容器内无法直连外网时会卡在 ACME 目录请求超时；只设 HTTPS，反向代理 `nginx:80` 走明文 http，不被代理接管。
- 编排使用 `${VAR:-}` 而非 `${VAR:?}`，是为了让两个文件在无 `.env` 变量的 CI／本地场景下也能通过 `config -q`；空值的影响被限制在「启用 tls profile 时该容器起不来」。

## 5. 卷清单

| 卷名（实际名称） | 用途 |
| --- | --- |
| `pgdata`（`home-toolkit-pgdata`） | PostgreSQL 数据，挂到 `/var/lib/postgresql` |
| `redisdata`（`home-toolkit-redisdata`） | Redis AOF 数据 |
| `mediadata`（`home-toolkit-media`） | 富文本上传目录，backend 读写、nginx 只读共享 |
| `caddy-data`（`home-toolkit-caddy-data`） | Caddy 签发的证书与私钥，**务必纳入备份**，重签过频会触发 CA 速率限制 |
| `caddy-config`（`home-toolkit-caddy-config`） | Caddy 运行配置，重建容器后复用 |

固定卷名便于运维定位与备份。

## 6. 运维要点与坑

- **重建 backend 后 nginx 502**：nginx upstream 使用启动时解析的静态 IP，执行一次 `docker compose ... restart nginx` 即可。

```bash
docker compose -f docker-compose.infra.yml -f docker-compose.yml restart nginx
```

- **postgres 18+ 的 PGDATA 在 `/var/lib/postgresql/<major>/docker`**（本机 `postgres:19-alpine` 为 `/var/lib/postgresql/19/docker`），镜像声明的 `VOLUME` 是父目录 `/var/lib/postgresql`。命名卷必须挂父目录，不能沿用旧版 `/var/lib/postgresql/data`，否则真实数据写入镜像自带匿名卷，`pgdata` 卷形同虚设。
- **`SECURE_SSL_REDIRECT` 下健康检查必须带 `X-Forwarded-Proto: https`**：backend 探针直接请求 `/healthz` 并带该头；nginx 探针用 `wget` 带同一头；nginx 的 `geo` 已信任 `127.0.0.1/32`。改探活时不要丢掉这个头。
- **Caddy 官方镜像不含 `dns.providers.cloudflare`**：直接跑 `caddy:2-alpine` 会报 module not registered 并反复重启，必须用 `docker/caddy.Dockerfile` 自建，不要改回官方镜像。
- **登录端点必须带尾斜杠** `/api/auth/login/`：不带会 301，浏览器把 POST 降级成 GET，得到 405。
- **cloudflared 镜像 tag**：编排中为 `latest` 占位；联网后请固定到具体 tag 或 digest，避免隐式升级带来的行为变化。
- **首次初始化脚本**：`docker/init/01_extensions.sql` 只在数据目录为空时执行，用于启用 `pg_trgm`；已有数据卷不会重跑。
