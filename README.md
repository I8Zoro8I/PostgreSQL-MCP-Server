# PostgreSQL 只读 MCP Server

让 Codex、Claude Desktop 和 Cursor 按任务需要查询 PostgreSQL 的对象、函数定义和业务数据。服务不执行数据库写入，也不提供文件操作。

## 安装和接入

安装依赖：`npm ci`。本服务使用 stdio，由 MCP 客户端启动。连接参数可放在项目根目录的 `.env`，也可通过 MCP 客户端注入。不要提交连接凭据，日常使用独立的只读角色。

Codex 配置示例（`~/.codex/config.toml`）：

```toml
[mcp_servers.postgres_safe]
command = "node"
args = ["/absolute/path/to/mcp/src/server.js"]

[mcp_servers.postgres_safe.env]
DATABASE_URLS = '{"gofishing":"postgresql://ai_reader:replace_me@localhost/gofishing","tide":"postgresql://ai_reader:replace_me@localhost/tide"}'
MCP_STATEMENT_TIMEOUT_MS = "10000"
MCP_MAX_RESULT_ROWS = "100"
MCP_MAX_RESULT_BYTES = "1048576"
```

单库配置仍支持 `DATABASE_URL`，它的别名是 `default`。修改配置后重新启动客户端，使其重新加载工具。Cherry Studio 使用相同的命令、参数和环境变量。

![Cherry Studio 导入 PostgreSQL MCP Server 示例](docs/image/img.png)

## 自动选择数据库

Codex 从任务或工作区识别项目名，通过工具的 `project` 参数传入。只要 `DATABASE_URLS` 中配置了 `gofishing`，`gofishing_merchant`、`GoFishing-Merchant` 和 `GoFishing——Merchant` 都能自动选择它，无需逐个配置子项目。

1. 显式传 `database` 优先，适用于查看其他库或参考库。
2. 未指定库时，用工具参数 `project`、环境变量 `MCP_PROJECT_NAME`、启动工作目录名依次确定项目。服务自己的源码根目录不作为业务项目。
3. 项目先查 `MCP_PROJECT_DATABASES` 的显式映射，再匹配数据库别名；相同名称或后接分隔符的前缀可匹配，优先最具体的别名。例如 `MCP_PROJECT_DATABASES = '{"legacy-merchant":"gofishing"}'`。
4. 没有项目线索时，唯一配置的库可以直接使用；有项目但匹配不到，或多个库无法区分时，会列出候选库且不执行查询。成功结果包含实际使用的数据库别名。

## Codex 调用方式

用户不需要说“调用 MCP”。当排查或实现依赖当前库的表结构、函数版本、数据或执行计划时，Codex 应主动用最窄的工具核实。已有代码或上下文足够、只需通用建议，或用户明确要求不查库时，直接在对话中处理。

| 工具 | 用途 |
| --- | --- |
| `search_objects` | 按名称片段或数据库注释搜索 Schema、表、视图、物化视图、字段和函数。可按 `schema`、`type` 缩小范围，默认 20 条，最多返回 100 条，名称完全匹配优先。`keyword` 可省略或留空以搜索全部对象。 |
| `list_schemas`、`list_tables` | 列出 Schema，或查看指定 Schema 的表和视图。 |
| `describe_table`、`describe_function` | 查看字段结构和注释，或读取函数定义和重载签名。 |
| `query_readonly` | 读取业务数据或统计；建议使用参数化 SQL，并对大表指定 `WHERE` 和 `LIMIT`。 |
| `explain_query` | 查看查询的预估计划，不执行 `EXPLAIN ANALYZE`。 |

例如在 `gofishing_merchant` 项目里排查“预约截止是在哪算的”，Codex 可以先读项目中的调用代码。如果仍需核实库中实际的函数版本，就用 `search_objects` 定位，再用 `describe_function` 查看定义。对象搜索只读 PostgreSQL 目录，注释是参考资料。

## 只读边界

- 自由查询接受单条 `SELECT`、`VALUES`、`SHOW` 或非 `ANALYZE` 的 `EXPLAIN`。所有数据库工具都通过 `BEGIN READ ONLY` 执行，并受语句超时、返回行数和响应字节数限制。行数截断时返回 `truncated: true`。
- 不提供创建函数、数据库写入或本地审批工具。旧的写审批环境变量可移除，不能恢复写能力。
- 建议使用最小权限的只读账号，并审查账号可执行的外部访问或有副作用的函数；只读事务不能阻止函数对外部系统产生影响。
- 遇到 PostgreSQL `42501` 权限不足时，工具可能返回供 DBA 审核的只读授权建议，不会自动执行。

运行 `npm test` 验证工具注册、SQL 校验和选库规则，测试不依赖目标数据库。
