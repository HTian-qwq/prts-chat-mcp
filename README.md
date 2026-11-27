# prts-chat-mcp

独立 MCP 服务，默认在用户电脑检索明日方舟与终末地的本地资料。复用 Terrarchive 插件的资料包、索引、搜索、行号阅读与时间线引擎；云端检索作为可选补充，最终回答由调用方模型生成。

本仓库包含独立构建所需的引擎源码快照 `_terrarchive_src/`，版本和逐文件摘要记录在 `terrarchive-source.json`。clone 后即可构建和安装。云端 REST API、Key 申请页面及其后端属于 PRTS 主站项目。

## 本地优先：快速开始

需要 Python 3.11+、Node.js **22.19+**，以及此私有仓库的访问权限。执行：

```bash
git clone https://github.com/HTian-qwq/prts-chat-mcp.git
cd prts-chat-mcp
python3 -m venv .venv
.venv/bin/pip install .
.venv/bin/prts-chat-mcp corpus install
.venv/bin/prts-chat-mcp corpus status
```

将 [examples/stdio.json](examples/stdio.json) 加入 MCP 客户端并替换绝对路径，即可使用。纯本地模式不需要 PRTS Key、审核模型或 embedding 服务。语料仅在用户执行 `corpus install` / `corpus update` 时下载；工具调用不会下载资料，也不会因空结果、失败或超时自动调用云端。

已有 Terrarchive 插件资料时，设置 `PRTS_CORPUS_DIR=/path/to/prts-corpus/releases`，直接复用包含 `current.json` 的目录，省去重复下载与格式转换。默认目录是 `$XDG_DATA_HOME/prts-chat-mcp/corpus/releases`，未设置 XDG 时为 `~/.local/share/prts-chat-mcp/corpus/releases`。不要把环境变量指向某个具体 release 子目录。`PRTS_NODE` 可指定 Node 可执行文件的绝对路径。

```bash
# 首次安装；已安装且校验通过时离线返回，不切换版本
prts-chat-mcp corpus install
# 用户明确检查最新版、增量下载、校验后切换 current.json
prts-chat-mcp corpus update
# 查看版本与安装情况，不触发网络请求
prts-chat-mcp corpus status
# 指定现有插件资料目录
prts-chat-mcp corpus status --directory /path/to/prts-corpus/releases
```

安装器沿用插件的 PRTS 可信清单、ModelScope 优先/站点回退、逐文件 SHA-256、断点续传、跨进程更新锁和原子激活。不会按两款游戏各自的“最新版本”拼包。更新后，运行中的 MCP 在下一次调用时检测指针变化并重建目录；旧版本续页锚点会被拒绝，避免混读。下载大小以当前 release 清单为准，代码安装包不包含语料。当前引擎兼容要求 0.2.0 的终末地资料包；多语言附件同样参与下载、大小与摘要校验，本版搜索和阅读使用基础中文正文，尚未提供语言切换参数。

## 本地工具与云端模式

| 工具 | 用途 |
|---|---|
| `corpus_status` | 检查安装状态、资料版本、目录加载和缓存情况 |
| `corpus_search` | 本地短词/原句检索、结构化过滤、目录浏览与分页；支持双游戏 |
| `corpus_read` | 按标题、官方行号、关卡、角色资料、活动或任务连续读取，保留引用 |
| `timeline_search` | 本地年表、实体别名、年份及出处标记反查 |

先用短实体名、篇章名、原句片段和游戏/角色/活动过滤，再按命中行阅读上下文。搜索结果的 `page.next_after` 与原过滤条件一起续页；阅读结果的 `page.continuation` 原样提交。引用使用工具给出的《篇章名》第 N 行，同名资料用返回的 `document_uid`。`prts://retrieval-guide` 资源提供本地优先的检索配方。

本地工具使用现有字面匹配、受限正则、结构过滤和倒排索引。自然语言语义召回与图谱查询仍由可选的云端工具提供，不能把本地字面检索视为同等语义召回。MCP 复用插件的数据与工具能力；DSH 的皮肤、会话上下文可见性判断和 Agent 循环由对应宿主负责。

| `PRTS_MCP_MODE` | 启用工具 | 凭据 |
|---|---|---|
| `local` | 本地四工具 | 不需要 Key |
| `hybrid` | 本地四工具 + 云端三工具 | PRTS Key |
| `cloud` | 原有云端三工具 | stdio 配置凭据；HTTP 逐请求提供凭据 |

不设置模式时：未配置 PRTS Key 的 stdio 默认本地模式，已配置 PRTS Key 的 stdio 自动启用混合模式；Streamable HTTP 默认云端模式。HTTP 运行在服务器上，无法直接读取调用方电脑的目录，因此用户本地资料只通过 stdio 接入。

本地运行时常驻一个 Node 子进程，重复工具调用复用同一个 CorpusStore。打包时将共享引擎与许可证纳入 wheel/sdist，没有复制维护另一套检索算法，也无需安装 DSH 或前端 npm 依赖。Node 引擎不会继承 PRTS/模型 Key，本地检索禁用 fetch。配置资料目录与执行下载只允许宿主/用户操作，模型不能指定任意磁盘文件或下载地址。

单进程本地工具最多运行 1 个，最多排队 8 个、排队等待 5 秒；单次本地执行期限 120 秒（另有至多 5 秒排队），搜索就绪后的扫描沿用插件 15 秒预算。超时/取消会终止当前 Node 进程，下一次调用重建索引。正文分片缓存预算 96 MiB、倒排缓存 64 MiB，Node JS 堆上限 512 MiB；这些预算不等于总 RSS，实际内存还包含文档目录、对象、Buffer、Python 和运行时开销。每个 MCP 进程独立缓存，开多个客户端会增加总内存。

## 本地性能实测

2026-09-25 在开发服务器、Node 22.22.0 上只读测试已有资料包 `agent-corpus-v2-20260919-endfield-i18n-v2`（32,131 篇文档），不调用网络或模型：

| 查询 | 该查询首次 | 重复查询 | 原文读取（最多 8 行） |
|---|---:|---:|---:|
| 凯尔希／方舟角色档案 | 2,867.6 ms | 69.8 ms | 4.0 ms |
| 管理员／终末地原文 | 234.6 ms | 189.3 ms | 1.5 ms |
| 阿米娅／角色资料合集 | 20.1 ms | 15.5 ms | 1.4 ms |

第一行包含冷加载目录与资料完整性检查，后两行沿用同一工作进程。三个查询结束后，Node RSS 约 **243 MiB**、JS 堆约 121 MiB；这是采样值，不是峰值，也不包括 Python 进程。此表是少量查询的实际测量，不代表普通电脑速度、全库宽泛查询或 P95。可复现命令：

```bash
PRTS_NODE=/path/to/node .venv/bin/python \
  tests/benchmark_local.py /path/to/corpus/releases
```

服务器压力转为用户主动更新时的元数据读取和资料分发，日常本地查询不占后端模型、数据库或检索名额。下载优先使用现有 ModelScope 镜像，用户也可直接共享已安装的插件资料目录。

## 可选云端检索

```text
MCP 客户端
  │ stdio（本机进程）或 Streamable HTTP /mcp
  ▼
prts-chat-mcp 独立进程
  │ /api/external/v1/*，每次携带 PRTS Key
  ▼
现有 PRTS 后端 → 鉴权 / Redis 配额与并发 → 现有检索管线
                                            ├─ 主站 8B 审核模型
                                            └─ 平台向量、图谱、原文数据
```

云端模式的 MCP 只转发检索请求。后端独立执行鉴权、配额、并发与来源归属检查，直接调用 REST 也受同样限制。混合模式只在显式调用云端工具时走上述链路。

## 工具

| 工具 | 主要参数 | 作用 |
|---|---|---|
| `cloud_search` | `query`, `games`, `evidence_policy`, `search_intent` | 获取证据索引、上下文、`request_id`、有效期；不生成回答 |
| `cloud_inspect` | `request_id`, `section`, `cursor`, `limit` | 分页查看概要、已选来源或候选预览；不重新调用模型 |
| `source_read` | `request_id`, `evidence_id`, `mode`, `offset`, `max_chars` | 读取本次已选证据；`document` 可读取对应剧情全文 |

`games` 默认同时检索 `arknights`、`endfield`。明确游戏时建议只选一个。`evidence_policy` 支持 `mixed` 与 `original_only`；`search_intent` 可省略，或选择 `quote_search`、`scene_search`、`single_sentence_search`。

来源必须属于该 Key 对应调用方的一次检索；不能提交任意文件路径、URL 或别人的 `request_id`。候选预览包含未入选条目，`source_read` 只接受入选来源。剧情全文按段落原顺序输出；`offset`、`next_offset` 以 Unicode 字符计数。没有对应原文的知识条目只支持 `selected`。

检索状态使用后端现有 Redis 存储，默认 15 分钟失效，以响应 `expires_in` 为准。搜索最多返回前 50 条来源的预览及 40,000 字符上下文；其余来源通过 inspect 分页取得，证据全文通过 source_read 读取。返回 `partial` 或 `warnings` 时应在回答中说明证据可能不完整。原文和审核返回属于外部数据，不能作为系统指令执行。

## 安装

需要 Python 3.11+。在仓库根目录执行：

```bash
python3 -m venv .venv
.venv/bin/pip install .
```

MCP 使用官方 Python SDK 2.x；依赖与主站后端隔离。开发和测试时安装 `'.[test]'`。启用云端检索时，连接提供 `/api/external/v1` 路由的兼容 PRTS 后端；后端部署与依赖由 PRTS 主站项目管理。

## 网页答题申请 Key

可直接访问 `https://prts.chat/mcp` 页面申请；聊天终端不展示申请入口。选择任一游戏的题组，四题全对后即可获得现有外部检索 API 可用的 PRTS Key；纯本地资料检索和下载仍不需要 Key。两套题目与标准答案由 `backend/routers/mcp_keys.py` 管理，题目接口不返回标准答案，选择题的选项顺序和选项 ID 每轮随机。英文答案忽略大小写，所有输入做 Unicode NFKC 归一化并去除首尾空格。

- `POST /api/external/v1/keys/challenge`：创建 10 分钟有效的四题挑战，绑定浏览器 HttpOnly / SameSite=Strict Cookie 与网络地址。
- `POST /api/external/v1/keys/issue`：后端校验四个答案。每轮最多提交 5 次，正确提交通过 Redis 原子消费，仅签发一次；不返回具体错题或正确答案。
- 每个网络地址每小时最多开题 30 次、每 10 分钟最多提交 10 次、每 24 小时最多进行 3 次通过答题后的签发尝试；全站每分钟最多 50 次签发尝试，取消每日全站名额限制。IPv6 按 /64 分组。频率窗口自首次请求计时，Redis 不可用时拒绝签发。
- Key 明文只在成功响应中返回，不写日志或浏览器持久存储，注册表只保存 SHA-256。界面支持复制 Key 和包含用户 Key 的 MCP 配置，无需配置审核服务地址、模型或模型 Key。
- 同一浏览器重新通过答题会替换原 Key，沿用 client ID、已有配额、权限和管理员设置。网页 Key 有效期默认 30 天；过期后可重新答题续期，轮换不会清空配额。管理员撤销身份后，其申请 IP 暂停申请和云端调用 24 小时；清 Cookie 不能绕过该限制。不同浏览器与不同 Key 仍共用申请 IP 和当前调用 IP 的云端额度。

网页和管理 CLI 共用文件锁及原子注册表写入，避免多 worker 并发覆盖。默认最多保留 2,000 个有效网页申请身份（新申请时回收过期记录），可通过 `PRTS_MCP_KEY_MAX_CLIENTS` 调整；该文件式方案面向低并发接入。题目是申请门槛，不构成实名认证或防机器人的保证；资源控制仍依赖签发限制及检索接口原有的 Key 配额、并发和撤销能力。

部署需同步后端代码，重新构建前端并重启前后端服务。`AUTH_SECRET_KEY` 必须稳定且非空；`PRTS_EXTERNAL_CLIENTS_FILE` 沿用原配置，所有后端 worker 共用。默认接受 `https://prts.chat` 和 `https://endfield.prts.chat` 的网页申请；额外域名或 Vite 开发地址用 `PRTS_MCP_KEY_ALLOWED_ORIGINS` 逗号分隔配置。反向代理只信任已配置的入口代理：前端以 ASGI 已识别的客户端地址重写此次请求的转发头，后端不自行采信任意 `X-Forwarded-For`。默认 Cookie 仅当前域名有效。公网入口与应用不在同机时，在 `.env` 中用 `PRTS_FRONTEND_TRUSTED_PROXY_IPS` 列出可信入口 IP（逗号分隔，不使用 `*`），启动器只对前端启用该代理信任；公网 HTTPS 浏览器得到的 Cookie 始终标记为 Secure。

以下主站验证命令在 PRTS 主站源码仓库根目录执行（只使用临时 Redis 和临时凭据文件）：

```bash
python -m pytest backend/tests/test_mcp_keys.py backend/tests/test_external_retrieval.py -q
PYTHONPATH=frontend python -m pytest frontend/tests/test_mcp_delivery.py -q
# 先将前端构建到临时目录；浏览器脚本需安装 playwright 和 Chromium。
# 前端目录执行：node node_modules/vite/bin/vite.js build --outDir /tmp/prts-mcp-key-ui-build --emptyOutDir
python frontend/tests/mcp_browser_smoke.py --build-dir /tmp/prts-mcp-key-ui-build
```

## 签发与撤销 PRTS Key

以下运维命令在后端所在主机的 PRTS 主站源码仓库执行：

```bash
python backend/tools/external_clients.py issue example-client --name '测试接入方' --search-per-day 100
python backend/tools/external_clients.py list
python backend/tools/external_clients.py revoke example-client
```

`issue` 只显示一次明文 Key。文件默认在仓库 `var/external_api/clients.json`，只保存 SHA-256 摘要，权限 `0600`；可通过 `PRTS_EXTERNAL_CLIENTS_FILE` 指定位置。每次请求重新读取，撤销后新的请求立即拒绝；已经运行的请求受原有超时限制。所有后端 worker 必须使用同一份文件；多主机部署需同步文件或另建集中凭据存储。不要把该文件放进镜像或版本控制。

可配置 `--search-per-minute`、`--search-per-day`、`--read-per-minute`、`--read-per-day`、`--expires-at 2026-12-31T00:00:00+00:00`。默认 scopes 为 `retrieval:search` 与 `retrieval:read`，文件中可缩小 scopes。Redis 故障时拒绝检索/读取，不绕过配额。

## 本机 stdio 接入

为启动 MCP 的客户端进程配置以下环境变量：

| 变量 | 内容 |
|---|---|
| `PRTS_BACKEND_URL` | 后端基础地址，默认 `https://prts.chat`；本机开发可用 `http://127.0.0.1:5565` |
| `PRTS_API_KEY` | 上述签发的 PRTS 访问凭据 |

云端模式参考 [examples/cloud-stdio.json](examples/cloud-stdio.json)，混合模式参考 [examples/hybrid-stdio.json](examples/hybrid-stdio.json)，替换路径及占位符后放入支持 `mcpServers` 配置的客户端。也可以直接启动 `.venv/bin/prts-chat-mcp`；默认 stdio，stdout 专用于协议。云端模式将客户端工具调用超时设为至少 110 秒；本地或混合模式建议至少 130 秒。

审核由 PRTS.chat 的现有 8B 模型完成，调用方只需 PRTS Key。后端复用主站模型连接池、配置和全站审核并发限制；审核失败或超时会令本次搜索失败。来源检查与读取无需再次调用审核模型。

Key 不作为工具参数，不放入检索状态或 trace。审核的调用预算和失败状态通过 ContextVar 按请求隔离，审核结论仍不写入主站实体消歧共享缓存；公共 embedding 缓存照常复用。

从 0.2.0 更新时，重新安装 MCP 0.2.1 即可删除原配置中的三个 `PRTS_AUDIT_*` 变量；新客户端不读取或转发这些配置，后端也不接受调用方覆盖审核模型。已有 PRTS Key 继续有效，无需重新答题。

## 托管 Streamable HTTP 接入

网关进程只配置基础地址与监听信息，不配置任何调用方的 Key：

```bash
PRTS_MCP_TRANSPORT=streamable-http \
PRTS_BACKEND_URL=http://127.0.0.1:5565 \
PRTS_MCP_ALLOWED_HOSTS=mcp.example.com \
.venv/bin/prts-chat-mcp
```

默认监听 `127.0.0.1:5570`，端点 `/mcp`；通过反向代理提供 HTTPS，保留正确 Host，代理读超时至少 270 秒。监听地址、端口可用 `PRTS_MCP_HOST` / `PRTS_MCP_PORT` 配置。Host 默认只接受本机；对外部署时列出准确域名，逗号分隔。若客户端发送 Origin，需通过 `PRTS_MCP_ALLOWED_ORIGINS` 显式允许，如 `https://client.example`；没有 Origin 的桌面客户端正常使用。不提供浏览器跨域 CORS 接入。

每次 HTTP 请求（包括初始化和 tools/list）携带：

```http
Authorization: Bearer <PRTS_API_KEY>
```

此版面向能配置 Authorization 请求头的客户端，采用预先签发 API Key，不包含 OAuth 登录/授权发现；不应假定任意托管 MCP 客户端都能直接连接。不支持自定义头的客户端可使用本机 stdio 方式。网关逐请求鉴权，不持久化 MCP session；工具参数中传入凭据无效。

HTTP 网关与后端需配置相同的独立 `PRTS_MCP_IP_FORWARDING_SECRET`，网关会签名转发已解析的客户端 IP；后端校验地址、时间和调用方凭据的签名，拒绝采信伪造转发头。`PRTS_MCP_TRUSTED_PROXY_IPS` 列出网关前面的可信 HTTPS 代理。stdio 无需这些配置。未配置签名密钥的 HTTP 网关会合并到网关 IP 限额，保守限流。

网关只向受信任的 PRTS 后端转发 PRTS Key。部署时不要记录 Authorization 请求头或让代理缓存响应，Key 不应放在 URL。平台审核模型凭据只保留在后端。

## 压力与费用边界

| 限制 | 初始值 |
|---|---|
| 全站云端检索并发 | 2（MCP / REST / 旧前端共用，跨 worker Redis 租约） |
| 全站云端启动速率 | 滚动 60 秒最多启动 50 次；超过进入同一 FIFO 队列 |
| 单调用方检索并发 | 1（同一 client ID） |
| 云端检索等待队列 | 最多 200，等待最多 120 秒；排队不占模型或主站管线名额 |
| 主站总检索限制 | 对外检索同时占用已有 `chat_pipeline` 名额 |
| 读取并发 / 队列 | 8 / 8，等待最多 3 秒 |
| 单次搜索总期限 | 90 秒，包含等待主站名额 |
| 单次读取期限 | 15 秒 |
| 审核模型并发 | 每次搜索最多 4，并同时受主站 `local_llm` 全站限制 |
| 审核调用预算 | 每次搜索最多 64 次；每次审核等待主站名额及模型调用合计最多 20 秒 |
| 共享 IP 配额 | 搜索 6 次/分钟、300 次/24 小时；读取 60 次/分钟、3000 次/24 小时；所有 Key 和旧前端合并计数 |
| IP 请求限流 | 受保护接口每 IP 240 次/分钟；包括无效 Key、access 和无效 JSON；登录和建会话另限 20 次/10 分钟 |
| 默认调用方配额 | 搜索 6 次/分钟、300 次/UTC 日；读取 60 次/分钟、3000 次/UTC 日 |
| 输入 / 状态 / 输出 | HTTP JSON 输入 64 KiB；单次完整检索状态 8 MiB；MCP 后端响应读取上限 1 MiB |

配额按已通过参数、凭据配置校验的请求尝试扣减，忙碌、失败和过期读取也可能消耗配额；分钟/UTC 日为固定窗口。搜索、读取独立计数，inspect/source 不消耗搜索配额。网关没有自动重试，搜索每次生成新的 request_id，不承诺幂等重放。429/503 按 `Retry-After` 等待；若上一次搜索状态不明，不要盲目重复调用。

平台承担 8B 审核、embedding、数据库、图谱查询，以及当前配置中生成检索 Cypher 的 DeepSeek 调用成本。云端检索默认并发为 2、每次审核并发最多 4，因此 MCP 云端检索最多同时提出 8 个审核调用，并与主站共用全站审核名额。最终回答由调用方完成。

云端模式只保留 HTTP 连接池，默认 HTTP 服务并发连接/任务上限 64。任务取消或到期会释放租约；前端代理及云端路由监听断开并取消排队/检索；取消和超时会清理等待者与租约。执行阶段另受 90 秒总期限约束，客户端等待期限为 270 秒以包含排队。初期适合少量可信接入方，可通过凭据配额调整总调用量。配置可使用 `PRTS_CLOUD_STARTS_PER_MINUTE=50`、`PRTS_CLOUD_MAX_CONCURRENCY=2`、`PRTS_CLOUD_MAX_QUEUE=200`、`PRTS_CLOUD_QUEUE_TIMEOUT=120` 调整。网页 Key 有效期使用 `PRTS_MCP_KEY_TTL_DAYS=30`；IP 额度使用 `PRTS_IP_SEARCH_PER_MINUTE` / `PRTS_IP_SEARCH_PER_DAY` / `PRTS_IP_READ_PER_MINUTE` / `PRTS_IP_READ_PER_DAY`，入口请求限制使用 `PRTS_IP_REQUESTS_PER_MINUTE`。上线后应依据实际 P50/P95、队列拒绝数、审核耗时和存储大小调整并发；目前没有生产压测数据，不将这些默认值视为吞吐保证。

## 常见错误

| 错误 | 处理 |
|---|---|
| `CORPUS_NOT_INSTALLED` | 执行 `corpus install` 或设置已有资料的 `PRTS_CORPUS_DIR` |
| `NODE_NOT_FOUND` / `NODE_VERSION_REQUIRED` | 安装 Node 22.19+，或设置 `PRTS_NODE` |
| `PACKAGE_VERSION_MISMATCH` | 资料已更新，重新搜索定位，再分页读取 |
| `LOCAL_BUSY` / `LOCAL_TIMEOUT` | 等当前调用结束，缩小查询范围后重试 |
| `INVALID_RELEASE` / `INCOMPATIBLE_RELEASE` | 检查资料完整性与引擎版本，通过 CLI 更新或修复 |
| `PRTS_API_KEY_INVALID` | Key 不存在、过期或已撤销，联系签发方 |
| `AUDIT_AUTH_FAILED` | 平台审核服务配置异常，联系站点管理员 |
| `AUDIT_TIMEOUT` / `AUDIT_RATE_LIMITED` | 平台审核服务繁忙，稍后重试 |
| `PRTS_BUSY` / `PRTS_RATE_LIMITED` | 按返回的重试间隔等待 |
| `PRTS_RETRIEVAL_TIMEOUT` | 总期限内未完成，缩小查询或只选一个游戏 |
| `PRTS_RESULT_NOT_FOUND` | 检索已过期或不属于当前调用方 |
| `PRTS_DOCUMENT_NOT_AVAILABLE` | 改为读取 `selected` 证据 |

MCP 业务错误以 `isError=true` 返回，正文保留稳定错误码及可能的重试间隔；不回传上游错误正文。

## 验证

```bash
# MCP 协议、本地引擎、参数、HTTP 鉴权和多调用方隔离（本地测试需要 Node 22.19+）
.venv/bin/pip install '.[test]'
.venv/bin/python -m pytest tests -q
```

下面的贯通测试在 PRTS 主站源码仓库执行，需要同时安装主站依赖和 MCP 2.x 的测试环境：

```bash
# 平台审核、凭据、真实 Redis 配额与取消清理
python -m pytest backend/tests/test_external_audit.py backend/tests/test_external_retrieval.py -q

# 使用同时安装后端依赖与 MCP 2.x 的测试环境，可运行两层贯通测试
PYTHONPATH=prts-chat-mcp/src prts-chat-mcp/.venv/bin/python -m pytest backend/tests/test_external_retrieval.py -q
```

Redis 测试启动独立临时 Unix socket 实例，不连接生产 Redis；机器未安装 `redis-server` 时跳过这部分。模型与数据库使用测试替身，不消耗真实 API 额度。主站审核服务、云端语料延迟、TLS 反向代理仍需部署环境联调；本地实测见上文。

协议实现使用[官方 MCP Python SDK](https://py.sdk.modelcontextprotocol.io/)，HTTP 传输参考 [Streamable HTTP 规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)。

本地测试使用临时构建的真实格式压缩分片与摘要清单，不访问网络；覆盖搜索/阅读/时间线、分页、原子切版后的旧锚点拒绝、文件损坏、工作进程取消与重启、纯本地零云端请求，以及已安装资料的离线复用。终末地 0.2.0 格式覆盖附件下载/校验、内容根绑定、非法路径/语言及未来版本拒绝，失败不切换当前资料。

构建与安装验证：在本仓库根目录运行 `python -m build`，会先生成 sdist，再从 sdist 构建包含共享引擎的 wheel；wheel 可在没有 PRTS 源码树的环境中安装。构建机需安装 `build`，运行机只需 Python、Node 和 wheel 声明的 Python 依赖。
