# 部署说明

面向运行 PRTS.chat 云端检索、托管 MCP 网关或签发 Key 的维护者。普通用户请看 [README](../README.md)。

云端 REST API、Key 申请页面与后端都属于 PRTS 主站项目；下文中的 `backend/...`、`frontend/...` 命令在主站仓库根目录执行。

## 架构

```text
MCP 客户端
  │ stdio（本机进程）或 Streamable HTTP /mcp
  ▼
prts-chat-mcp
  │ /api/external/v1/*，每次请求携带 PRTS Key
  ▼
PRTS 后端：鉴权 → Redis 配额与并发 → 检索管线
                                    ├─ 平台 8B 审核模型
                                    └─ 向量、图谱、原文数据
```

MCP 在云端模式下只转发请求，鉴权、配额、并发和来源归属都由后端执行；直接调用 REST 受同样限制。
审核模型凭据只在后端，调用方只需要 PRTS Key。审核失败或超时会使本次搜索失败；读取来源不再调用审核模型。

## 签发与撤销 Key（运维 CLI）

```bash
python backend/tools/external_clients.py issue example-client --name '测试接入方' --search-per-day 100
python backend/tools/external_clients.py list
python backend/tools/external_clients.py revoke example-client
```

- `issue` 只显示一次明文 Key。可选 `--search-per-minute`、`--search-per-day`、`--read-per-minute`、`--read-per-day`、
  `--expires-at 2026-12-31T00:00:00+00:00`。默认权限为 `retrieval:search` 与 `retrieval:read`，可在文件里缩小。
- 注册表默认在主站仓库 `var/external_api/clients.json`（权限 `0600`，只存 SHA-256），可用 `PRTS_EXTERNAL_CLIENTS_FILE` 指定。
  每次请求都会重新读取，撤销立即生效（已在运行的请求受原超时限制）。所有后端 worker 必须共用同一份文件；不要放进镜像或版本控制。
- Redis 故障时拒绝检索和读取，不绕过配额。

## 网页答题领取 Key

用户访问 `https://prts.chat/mcp`，选择一款游戏的题组，四题全对后领取 Key。题目和答案在主站 `backend/routers/mcp_keys.py`。

- `POST /api/external/v1/keys/challenge`：创建 10 分钟有效的题目，绑定浏览器 Cookie（HttpOnly、SameSite=Strict）与网络地址。
  选项顺序和 ID 每轮随机，题目接口不返回答案。
- `POST /api/external/v1/keys/issue`：校验答案。每轮最多提交 5 次，答对后只签发一次；不提示哪题错。
  英文答案忽略大小写，所有输入做 NFKC 归一化并去除首尾空格。
- 频率：每个网络地址每小时开题 30 次、每 10 分钟提交 10 次、每 24 小时签发 3 次；全站每分钟签发 50 次。IPv6 按 /64 计。Redis 不可用时拒绝签发。
- Key 明文只在成功响应中出现一次，不写日志，也不存在浏览器里。
- 同一浏览器重新答题会换新 Key，沿用原 client ID、配额和管理员设置。有效期默认 30 天（`PRTS_MCP_KEY_TTL_DAYS`）。
- 管理员撤销后，该身份的申请 IP 24 小时内不能再申请或调用云端；清 Cookie 不能绕过。
- 默认最多保留 2,000 个有效网页身份（`PRTS_MCP_KEY_MAX_CLIENTS`），新申请时回收过期记录。注册表是文件方案，适合低并发。
- 答题只是申请门槛，不是实名认证或反机器人保证；资源控制依靠签发频率、Key 配额、并发与撤销。

部署要点：

- `AUTH_SECRET_KEY` 必须稳定且非空；`PRTS_EXTERNAL_CLIENTS_FILE` 所有 worker 共用。
- 默认接受 `https://prts.chat` 和 `https://endfield.prts.chat` 的申请，其他来源用 `PRTS_MCP_KEY_ALLOWED_ORIGINS`（逗号分隔）添加。
- 前端用 ASGI 识别出的客户端地址重写转发头，后端不采信任意 `X-Forwarded-For`。公网入口与应用不在同一台机器时，
  在 `.env` 的 `PRTS_FRONTEND_TRUSTED_PROXY_IPS` 列出可信入口 IP（逗号分隔，不要用 `*`）。公网 HTTPS 下 Cookie 始终带 Secure。
- 修改后同步后端代码、重新构建前端并重启前后端。

## 托管 Streamable HTTP 网关

网关不保存任何调用方的 Key，只配置后端地址和监听信息：

```bash
PRTS_MCP_TRANSPORT=streamable-http \
PRTS_BACKEND_URL=http://127.0.0.1:5565 \
PRTS_MCP_ALLOWED_HOSTS=mcp.example.com \
.venv/bin/prts-chat-mcp
```

- 默认监听 `127.0.0.1:5570`，端点 `/mcp`；可用 `PRTS_MCP_HOST` / `PRTS_MCP_PORT` 修改。
- 通过反向代理提供 HTTPS，保留原 Host，代理读超时 **至少 270 秒**（含云端排队）。不要记录 `Authorization` 头，也不要缓存响应。
- `PRTS_MCP_ALLOWED_HOSTS` 列出对外域名（默认只接受本机）；客户端发送 Origin 时需在 `PRTS_MCP_ALLOWED_ORIGINS` 显式允许。不支持浏览器跨域。
- 每个 HTTP 请求（包括初始化和 `tools/list`）都要带 `Authorization: Bearer <PRTS_API_KEY>`。网关逐请求鉴权，不保存 MCP 会话。
  不支持 OAuth；不能配置请求头的客户端请改用本机 stdio。
- **客户端 IP**：网关与后端配置相同的 `PRTS_MCP_IP_FORWARDING_SECRET`，网关会签名转发客户端 IP，后端校验后才采信。
  `PRTS_MCP_TRUSTED_PROXY_IPS` 列出网关前面的可信代理。未配置签名密钥时，所有请求按网关 IP 合并限流。
- HTTP 网关运行在服务器上，读不到调用方电脑的资料，所以默认是云端模式；本地资料只能通过 stdio 使用。

## 限流与容量

| 限制 | 当前值 |
| --- | --- |
| 全站云端检索并发 | 2（MCP、REST、网页共用，跨 worker 的 Redis 租约） |
| 全站启动速率 | 每 60 秒最多启动 50 次，超出进入 FIFO 队列 |
| 云端排队 | 最多 200 个，最长等 120 秒；排队不占模型和检索名额 |
| 单个调用方并发 | 1 |
| 单次搜索期限 | 90 秒（执行阶段）；客户端总等待 270 秒（含排队） |
| 读取并发 / 队列 | 8 / 8，最多等 3 秒；单次读取 15 秒 |
| 审核模型 | 每次搜索并发 4、最多 64 次调用，单次审核 20 秒；同时受主站全站审核并发限制 |
| 每个 Key 的默认配额 | 搜索 6 次/分钟、300 次/UTC 日；读取 60 次/分钟、3000 次/UTC 日 |
| 每个 IP 的共享配额 | 同上数值，所有 Key 与网页端合并计数 |
| IP 请求限流 | 受保护接口每分钟 240 次（含无效 Key 与无效 JSON）；登录与建会话 10 分钟 20 次 |
| 大小限制 | HTTP JSON 输入 64 KiB；单次检索状态 8 MiB；MCP 读取后端响应上限 1 MiB |
| 检索结果 | 最多 50 条来源预览、4 万字上下文；状态保留 15 分钟 |

- 配额在参数和凭据校验通过后扣减；忙碌、失败的请求也可能计数。分钟与 UTC 日为固定窗口；inspect 不计搜索配额。
- 网关不自动重试，每次搜索都会生成新的 `request_id`。429 / 503 按 `Retry-After` 等待。
- 可调参数：`PRTS_CLOUD_STARTS_PER_MINUTE`、`PRTS_CLOUD_MAX_CONCURRENCY`、`PRTS_CLOUD_MAX_QUEUE`、`PRTS_CLOUD_QUEUE_TIMEOUT`、
  `PRTS_IP_SEARCH_PER_MINUTE` / `_PER_DAY`、`PRTS_IP_READ_PER_MINUTE` / `_PER_DAY`、`PRTS_IP_REQUESTS_PER_MINUTE`。
- 平台承担审核模型、embedding、数据库、图谱和生成 Cypher 的 DeepSeek 调用成本。以上数值不是吞吐保证，应按实际 P50/P95、
  排队拒绝数和审核耗时调整。

## 本地模式的资源边界

- 每个 MCP 进程常驻一个 Node 子进程；同时最多执行 1 个本地调用、排队 8 个（最多等 5 秒），单次 120 秒。超时或取消会结束 Node 进程，下次调用重建。
- 正文缓存 96 MiB、倒排缓存 64 MiB、Node 堆上限 512 MiB；实际内存还包括目录、Python 和运行时开销。
- Node 子进程不继承 PRTS Key 和模型 Key，本地检索禁用网络。资料目录和下载只能由用户配置，模型无法指定任意路径或下载地址。

## 测试

MCP 仓库：

```bash
.venv/bin/pip install '.[test]'
.venv/bin/python -m pytest tests -q
```

主站仓库（使用临时 Redis 和临时凭据文件，不消耗真实模型额度；没有 `redis-server` 时跳过 Redis 部分）：

```bash
python -m pytest backend/tests/test_mcp_keys.py backend/tests/test_external_retrieval.py backend/tests/test_external_audit.py -q
PYTHONPATH=frontend python -m pytest frontend/tests/test_mcp_delivery.py -q

# 两层贯通测试：需要同时装有主站依赖和 MCP 2.x 的环境
PYTHONPATH=prts-chat-mcp/src prts-chat-mcp/.venv/bin/python -m pytest backend/tests/test_external_retrieval.py -q

# 领取页浏览器冒烟：先把前端构建到临时目录（需要 playwright 和 Chromium）
#   cd frontend && node node_modules/vite/bin/vite.js build --outDir /tmp/prts-mcp-key-ui-build --emptyOutDir
python frontend/tests/mcp_browser_smoke.py --build-dir /tmp/prts-mcp-key-ui-build
```

审核服务、云端延迟和 TLS 反向代理需要在部署环境联调。

## 版本说明

- 从 0.2.0 升级到 0.2.1：删除客户端配置里的三个 `PRTS_AUDIT_*` 变量即可，新版本不再读取；已有 PRTS Key 继续有效。
- 协议实现使用 [官方 MCP Python SDK](https://py.sdk.modelcontextprotocol.io/)，HTTP 传输遵循
  [Streamable HTTP 规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)。
