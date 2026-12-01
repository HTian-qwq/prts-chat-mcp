# prts-chat-mcp

一个 MCP 服务，让 Claude Desktop、Cursor 等支持 MCP 的客户端检索《明日方舟》和《明日方舟：终末地》的资料：
剧情原文、干员档案、语音、自建 Wiki、活动时间线等，并按「《篇章名》第 N 行」引用。

- **本地模式（默认）**：资料下载到你的电脑，离线检索，不需要账号或 Key。
- **云端检索（可选）**：用 PRTS Key 调用 PRTS.chat 的语义检索（图谱、向量、原文），适合自然语言提问。

检索引擎与 [prts-terrarchive](https://github.com/HTian-qwq/prts-terrarchive) 插件相同，两者可以共用同一份资料。
MCP 只负责检索；回答由你的客户端模型生成。

## 快速开始（本地模式）

需要 Python **3.11+**、Node.js **22.19+**，以及本仓库的访问权限（目前为私有仓库）。

```bash
git clone https://github.com/HTian-qwq/prts-chat-mcp.git
cd prts-chat-mcp
python3 -m venv .venv
.venv/bin/pip install .
.venv/bin/prts-chat-mcp corpus install     # 下载资料（只在这一步联网）
```

然后把下面的配置加入 MCP 客户端，`command` 改成你本机的绝对路径：

```json
{
  "mcpServers": {
    "prts-chat-mcp": {
      "command": "/absolute/path/to/prts-chat-mcp/.venv/bin/prts-chat-mcp",
      "env": { "PRTS_MCP_MODE": "local" }
    }
  }
}
```

重启客户端后，就可以问「陈千语的干员档案里提到了什么」之类的问题。

> **已经装过 prts-terrarchive 插件？** 在 `env` 里加
> `"PRTS_CORPUS_DIR": "/path/to/.dsh/prts-corpus/releases"` 直接复用插件的资料，不用重复下载。
> 指向包含 `current.json` 的 `releases` 目录，不要指向其中某个版本子目录。

## 管理本地资料

```bash
prts-chat-mcp corpus install    # 首次安装；已装好时直接返回，不联网
prts-chat-mcp corpus update     # 检查并更新到最新资料
prts-chat-mcp corpus status     # 查看当前版本和安装情况（不联网）
prts-chat-mcp corpus status --directory /path/to/releases   # 查看指定目录
```

- 资料默认存放在 `~/.local/share/prts-chat-mcp/corpus/releases`（设置了 `XDG_DATA_HOME` 时在其下）。
- 只有执行 `install` / `update` 时才会下载；检索过程中不会下载，也不会因为没搜到而自动转去云端。
- 下载优先走 ModelScope 镜像，逐文件校验 SHA-256，支持断点续传；更新完成后才切换版本，运行中的 MCP 下次调用时自动用上新资料。

## 工具

**本地工具**（本地模式和混合模式）：

| 工具 | 用途 |
| --- | --- |
| `corpus_search` | 按关键词或原句检索，可按游戏、角色、活动等过滤，支持翻页 |
| `corpus_read` | 按标题、行号、关卡、角色资料、活动或任务读取原文 |
| `timeline_search` | 检索活动时间线，按年份、实体或出处反查 |
| `corpus_status` | 查看资料是否安装、版本和缓存情况 |

本地检索是字面匹配：用短实体名、篇章名或原句片段效果最好。按语义检索请用云端工具。
检索技巧见 MCP 资源 `prts://retrieval-guide`；参数细节与插件一致，见 [插件工具参考](https://github.com/HTian-qwq/prts-terrarchive/blob/main/docs/tools.md)。

**云端工具**（混合模式和云端模式，需要 PRTS Key）：

| 工具 | 用途 |
| --- | --- |
| `cloud_search` | 自然语言检索，返回证据列表和 `request_id`（不生成回答） |
| `cloud_inspect` | 分页查看本次检索的概要、入选来源或候选 |
| `source_read` | 读取本次检索入选的证据全文 |

`cloud_search` 的 `games` 默认两款都查，明确游戏时只选一个更快；`evidence_policy` 可选 `mixed`（默认）或 `original_only`（只要官方原文）。
一次检索的结果保留约 15 分钟（以返回的 `expires_in` 为准）。

## 使用云端检索

1. 打开 <https://prts.chat/mcp>，答对四道题即可领取 PRTS Key（有效期 30 天，过期后重新答题续期）。
2. 改用混合模式（本地 + 云端）配置：

   ```json
   {
     "mcpServers": {
       "prts-chat-mcp": {
         "command": "/absolute/path/to/prts-chat-mcp/.venv/bin/prts-chat-mcp",
         "env": {
           "PRTS_MCP_MODE": "hybrid",
           "PRTS_API_KEY": "你的 PRTS Key",
           "PRTS_CORPUS_DIR": "/absolute/path/to/prts-corpus/releases"
         }
       }
     }
   }
   ```

3. 把客户端的工具调用超时调到 **至少 130 秒**（只用云端模式时至少 110 秒）：云端检索在高峰时需要排队。

| `PRTS_MCP_MODE` | 可用工具 | 需要 Key |
| --- | --- | --- |
| `local` | 本地 4 个工具 | 否 |
| `hybrid` | 本地 4 个 + 云端 3 个 | 是 |
| `cloud` | 云端 3 个 | 是 |

不设置时：没有 Key 用本地模式，有 Key 用混合模式。更多示例见 [examples/](examples/)。

**额度**：每个 Key 每分钟 6 次、每天 300 次搜索；读取每分钟 60 次、每天 3000 次。
同一网络地址下的所有 Key 共用同样的额度。超出时返回 `PRTS_RATE_LIMITED`，按提示的时间等待即可。

## 常见错误

| 错误码 | 怎么办 |
| --- | --- |
| `CORPUS_NOT_INSTALLED` | 运行 `corpus install`，或用 `PRTS_CORPUS_DIR` 指向已有资料 |
| `NODE_NOT_FOUND` / `NODE_VERSION_REQUIRED` | 安装 Node.js 22.19+，或用 `PRTS_NODE` 指定 node 的绝对路径 |
| `PACKAGE_VERSION_MISMATCH` | 资料刚更新，重新搜索后再读取 |
| `LOCAL_BUSY` / `LOCAL_TIMEOUT` | 等上一个调用结束，或缩小查询范围 |
| `INVALID_RELEASE` / `INCOMPATIBLE_RELEASE` | 资料损坏或版本不兼容，运行 `corpus update` |
| `PRTS_API_KEY_INVALID` | Key 无效、过期或已撤销，到 prts.chat/mcp 重新领取 |
| `PRTS_BUSY` / `PRTS_RATE_LIMITED` | 服务繁忙或额度用完，按提示时间等待 |
| `PRTS_RETRIEVAL_TIMEOUT` | 检索超时，缩小问题范围或只查一款游戏 |
| `PRTS_RESULT_NOT_FOUND` | 检索结果已过期，重新 `cloud_search` |
| `PRTS_DOCUMENT_NOT_AVAILABLE` | 该来源没有剧情全文，用 `source_read` 的 `mode: "selected"` 读取入选内容 |
| `AUDIT_TIMEOUT` / `AUDIT_RATE_LIMITED` / `AUDIT_AUTH_FAILED` | 平台服务暂时异常，稍后重试；持续出现请联系站点管理员 |

## 资源占用

本地模式在后台常驻一个 Node 进程，重复调用复用已加载的索引。
在一台开发服务器上实测（3.2 万篇资料）：首次查询约 3 秒（含加载目录），之后单次查询几十到两百毫秒，读取原文几毫秒；
进程内存约 250 MB。同时打开多个客户端时，每个客户端各占一份。
复现方法：`PRTS_NODE=/path/to/node .venv/bin/python tests/benchmark_local.py /path/to/corpus/releases`。

## 开发

```bash
.venv/bin/pip install '.[test]'
.venv/bin/python -m pytest tests -q
python -m build      # 构建 sdist 和 wheel
```

本仓库在 `_terrarchive_src/` 内附带检索引擎的源码快照（版本记录在 `terrarchive-source.json`），clone 后即可独立构建。

自建云端网关、签发 / 撤销 Key、限流参数与主站侧测试见 [部署说明](docs/deployment.md)。
