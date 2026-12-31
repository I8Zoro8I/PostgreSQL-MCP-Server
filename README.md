# PostgreSQL 只读 MCP Server

通过 MCP 让 Codex、Claude Desktop、Cursor 和 Cherry Studio 查询 PostgreSQL 的表结构、函数定义和业务数据。支持多数据库配置、按项目自动选库、对象搜索和查询结果限制，使用 stdio 与客户端通信。

## 功能概览

- **结构查询**：列出 Schema、表和视图，查看字段、注释、主键及函数定义。
- **对象搜索**：按名称或数据库注释搜索 Schema、表、视图、物化视图、字段和函数。
- **审查工具**：搜索函数体、检查对象直接依赖、按字段组合查找表、查看活动查询及外部表服务器名称。
- **数据读取**：执行参数化只读 SQL，查看查询的预估执行计划。
- **项目选库**：根据项目名称匹配数据库别名，也可明确指定数据库。
- **查询限制**：通过只读事务、语句超时、返回行数和响应大小限制查询。

## 1. 安装项目

需要 Node.js 20 或更高版本、npm，以及可访问的 PostgreSQL 数据库。

```bash
git clone https://github.com/I8Zoro8I/PostgreSQL-MCP-Server.git
cd PostgreSQL-MCP-Server
npm ci
```

记下项目的绝对路径，后续客户端配置中的 `/absolute/path/to/PostgreSQL-MCP-Server` 均需替换为该路径。

## 2. 创建数据库只读账号

以下 SQL 由具备相应授权权限的数据库管理员在 DataGrip、psql 等数据库客户端中执行。示例数据库为 `retackle`，角色为 `ai_reader`。使用前替换数据库名和密码，并将 SQL 编辑器连接切换到目标数据库。

数据库角色在同一个 PostgreSQL 实例内共享，创建一次即可。Schema 和表权限需要在每个目标数据库中分别授予。

### 授权 public Schema

适用于业务表位于 `public` 的数据库。将 `replace_with_a_strong_password` 替换为独立的强密码，已有账号可跳过 `CREATE ROLE`。

```sql
-- 创建供 MCP 使用的独立登录角色，仅在首次配置时执行。
CREATE ROLE ai_reader LOGIN PASSWORD 'replace_with_a_strong_password';

-- 允许连接目标数据库，按实际情况替换 retackle。
GRANT CONNECT ON DATABASE retackle TO ai_reader;

-- 以下语句必须在目标数据库中执行。
GRANT USAGE ON SCHEMA public TO ai_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ai_reader;

-- 为当前执行角色以后在 public 中创建的表和视图授予读取权限。
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT ON TABLES TO ai_reader;
```

`USAGE` 允许访问 Schema 中的对象，`SELECT` 允许读取表和视图。只读账号只需上述权限，`CREATE` 会额外允许在 Schema 中创建对象。

### 授权多个业务 Schema

如果业务表分布在多个 Schema，可在目标数据库执行以下脚本。它覆盖当前已有的全部非系统 Schema，请先确认这些 Schema 中的数据都允许该账号读取。仅开放部分业务数据时，使用上面的脚本并将 `public` 替换为需要开放的 Schema。

```sql
-- 允许连接目标数据库，按实际情况替换 retackle。
GRANT CONNECT ON DATABASE retackle TO ai_reader;

DO $$
DECLARE
    v_schema_name text;
BEGIN
    FOR v_schema_name IN
        SELECT nspname
        FROM pg_namespace
        WHERE nspname <> 'information_schema'
          AND nspname !~ '^pg_'
    LOOP
        EXECUTE format(
            'GRANT USAGE ON SCHEMA %I TO %I',
            v_schema_name,
            'ai_reader'
        );
        EXECUTE format(
            'GRANT SELECT ON ALL TABLES IN SCHEMA %I TO %I',
            v_schema_name,
            'ai_reader'
        );
        EXECUTE format(
            'ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT ON TABLES TO %I',
            v_schema_name,
            'ai_reader'
        );
    END LOOP;
END;
$$;
```

### 让以后新建的表也能读取

`ALTER DEFAULT PRIVILEGES` 只影响指定角色以后创建的对象。上面的写法作用于执行 SQL 的当前角色。若实际建表使用 `app_owner`，需要为 `app_owner` 单独配置。以下语句应由 `app_owner`、有权管理其默认权限的角色成员或超级用户执行，并替换实际角色名及 Schema。

```sql
-- 每个实际建表角色、每个业务 Schema 分别配置。
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
    GRANT SELECT ON TABLES TO ai_reader;
```

创建对象时，PostgreSQL 使用当时实际创建角色的默认权限，角色成员关系不会自动带入其他角色的默认权限。例如，迁移账号是 `app_owner` 的成员，但直接以迁移账号建表时，仍需配置迁移账号的默认权限；迁移过程中先执行 `SET ROLE app_owner` 再建表时，才使用 `app_owner` 的默认权限。

默认权限不会补授已有表。新增 Schema 后，需要补授该 Schema 的 `USAGE`、已有表的 `SELECT`，并为相应建表角色配置默认权限。

### 验证账号权限

使用 `ai_reader` 新建数据库连接，在目标数据库执行以下查询。将 `public.your_table` 替换为实际业务表名。

```sql
SELECT current_user, current_database();
SELECT * FROM public.your_table LIMIT 1;
```

能登录并读到目标表，即可继续接入 MCP。表启用了行级安全策略（RLS）时，查询结果还受相应策略约束。

## 3. 配置数据库连接

在项目根目录创建 `.env`，或者通过 MCP 客户端的环境变量传入连接配置。客户端注入的同名环境变量优先于 `.env`。

### 单数据库

```dotenv
DATABASE_URL=postgresql://ai_reader:replace_me@127.0.0.1:5432/retackle
```

单库使用 `DATABASE_URL` 时，工具中的数据库别名为 `default`。

### 多数据库

```dotenv
DATABASE_URLS='{"retackle":"postgresql://ai_reader:replace_me@127.0.0.1:5432/retackle","gofishing":"postgresql://ai_reader:replace_me@127.0.0.1:5432/gofishing"}'
```

`DATABASE_URLS` 的键是供工具选库的别名，连接字符串末尾是实际数据库名。配置了 `DATABASE_URLS` 时优先使用它。密码含 `@`、`:`、`/`、`#` 等特殊字符时，需要对连接字符串中的密码进行 URL 编码。

### 可选配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MCP_STATEMENT_TIMEOUT_MS` | `10000` | 单条 SQL 的执行超时，单位为毫秒。 |
| `MCP_MAX_RESULT_ROWS` | `100` | 单次查询最多返回的行数。 |
| `MCP_MAX_RESULT_BYTES` | `1048576` | 返回 JSON 文本的最大 UTF-8 字节数，超过后返回错误。 |
| `MCP_PROJECT_NAME` | 未设置 | 未显式指定数据库和项目时，提供默认项目名。 |
| `MCP_PROJECT_DATABASES` | `{}` | 项目名到数据库别名的 JSON 映射，例如 `{"legacy-merchant":"gofishing"}`。 |

`.env` 已加入 Git 忽略规则。连接密码应只保存在本地配置或客户端环境变量中。

## 4. 接入 MCP 客户端

本服务由 MCP 客户端通过 stdio 启动。命令为 `node`，参数为项目中 `src/server.js` 的绝对路径。

### Codex

在 `~/.codex/config.toml` 中添加以下配置。若连接信息已经写入项目根目录的 `.env`，可省略整个 `env` 配置段。

```toml
[mcp_servers.postgres_safe]
command = "node"
args = ["/absolute/path/to/PostgreSQL-MCP-Server/src/server.js"]

[mcp_servers.postgres_safe.env]
DATABASE_URLS = '{"retackle":"postgresql://ai_reader:replace_me@127.0.0.1:5432/retackle","gofishing":"postgresql://ai_reader:replace_me@127.0.0.1:5432/gofishing"}'
MCP_STATEMENT_TIMEOUT_MS = "10000"
MCP_MAX_RESULT_ROWS = "100"
MCP_MAX_RESULT_BYTES = "1048576"
```

### Claude Desktop、Cursor 和 Cherry Studio

在客户端的 MCP 设置中创建 stdio 服务。支持 `mcpServers` 格式的配置入口可参考以下 JSON，具体配置文件位置以客户端为准。

```json
{
  "mcpServers": {
    "postgres_safe": {
      "command": "node",
      "args": ["/absolute/path/to/PostgreSQL-MCP-Server/src/server.js"],
      "env": {
        "DATABASE_URL": "postgresql://ai_reader:replace_me@127.0.0.1:5432/retackle"
      }
    }
  }
}
```

Cherry Studio 也可以在界面中分别填写名称、命令、参数和环境变量。

![Cherry Studio 导入 PostgreSQL MCP Server 示例](docs/image/img.png)

保存配置后重新启动客户端，确认服务已启用且能列出工具。如果客户端找不到 `node`，将 `command` 替换为本机 Node.js 可执行文件的绝对路径。

## 5. 开始使用

接入完成后，可以直接用自然语言描述任务。

| 需求 | 提问示例 |
| --- | --- |
| 验证连接 | “列出 retackle 数据库中的 Schema，并确认实际连接的数据库。” |
| 查找业务对象 | “在 retackle 中搜索与订单有关的表、字段和函数。” |
| 查看表结构 | “查看 retackle 的 public.orders 表结构和字段注释。” |
| 读取函数 | “查看 gofishing 中 public.list_ship 的函数定义，包括所有重载。” |
| 搜索函数体 | “在 pkg_admin_v2 搜索包含 angler_fish_intertidal 但不包含 taxon_id 的函数。” |
| 检查依赖 | “检查 pkg_user.login(json) 被哪些对象依赖，结合函数体搜索核实调用方。” |
| 按字段找表 | “找出有 fish_latin 但没有 taxon_id 的表。” |
| 查看活动查询 | “查看当前库执行超过 60 秒且包含 list_sys 的活动 SQL。” |
| 查看外部表 | “检查 public.solot_express 的对象类型和外部服务器。” |
| 查询数据 | “查询 retackle 的 public.orders 最近 10 条订单，先确认字段，再按创建时间排序。” |
| 分析性能 | “查看这条 SELECT 的预估执行计划，分析扫描和索引使用情况。” |

示例中的业务对象需要替换为实际名称。对象名不确定时，先搜索再查看结构。

Codex 会根据任务需要选择工具。排查或实现依赖当前库的表结构、函数版本、数据或执行计划时，应主动查询；已有代码或上下文足够、只需通用建议，或用户明确要求不查库时，可直接在对话中处理。

### 工具参数示例

以下 JSON 用于理解客户端调用参数，日常使用自然语言描述需求即可。

搜索订单相关对象。

```json
{
  "database": "retackle",
  "keyword": "订单",
  "limit": 20
}
```

上例对应 `search_objects`。通过 `query_readonly` 验证连接时，可传入以下参数。

```json
{
  "database": "retackle",
  "sql": "SELECT current_database() AS database_name, current_user AS role_name",
  "params": []
}
```

业务查询优先使用 `$1`、`$2` 等占位符，并通过 `params` 传值。大表查询应提供明确的 `WHERE` 条件及 `LIMIT`。

### 审查工具参数

| 工具 | 主要参数 |
| --- | --- |
| `describe_function` | `schema`、`function`、可选 `argumentTypes`（例如 `json` 或 `integer,text`，空字符串匹配无参数）。省略参数类型时返回全部重载。 |
| `search_function_source` | `includes`、`excludes`（可选）、`schema`（可选）、`fullSource`（默认 `false`）。多个包含词均须命中，排除词均不得命中；按字面匹配，不区分大小写。默认返回首个命中词附近片段。 |
| `inspect_dependencies` | `schema`、`name`、`type`（`table`、`view` 或 `function`）、`argumentTypes`（函数必填）、`direction`（默认 `dependents`，反向为 `dependencies`）。 |
| `find_tables_by_columns` | `includes`、`excludes`（可选）、`schema`（可选）、`type`（可选：`table`、`partitioned_table`、`view`、`materialized_view`、`foreign_table`）。字段名精确匹配。 |
| `list_active_queries` | 可选 `user`、`application`、`minRunningSeconds`、`query`。只查看当前数据库中的活动查询并排除当前连接。 |
| `describe_table` | 保留原有参数和字段结果，追加 `object_type`、`foreign_server`。 |

新增列表工具默认返回 20 行，最多 100 行，并受全局结果限制。所有工具继续支持 `database` 和 `project`。

`inspect_dependencies` 基于 PostgreSQL `pg_depend`，仅返回目录记录的直接依赖。字符串定义的函数体和动态 SQL 的引用可能未被记录，应结合 `search_function_source` 核实；源码命中属于候选引用。空结果也可能表示对象不存在，建议先核实对象定义。

活动查询的 SQL、状态等信息受数据库账号权限限制，其他账号的查询可能不可见。工具仅查看活动查询，不提供取消查询或终止会话能力。排查时无需为此给只读账号授予会话管理权限。

### 自动选择数据库

客户端可从任务或工作区识别项目名，通过工具的 `project` 参数传入。配置了 `gofishing` 别名后，`gofishing_merchant`、`GoFishing-Merchant` 和 `GoFishing——Merchant` 都能匹配该库。

1. 显式传入 `database` 时优先使用它，适用于查看其他库或参考库。
2. 未指定库时，用工具参数 `project`、环境变量 `MCP_PROJECT_NAME`、启动工作目录名依次确定项目。服务自己的源码根目录不作为业务项目。
3. 项目先查 `MCP_PROJECT_DATABASES` 显式映射，再匹配数据库别名；相同名称或后接分隔符的前缀可匹配，优先最具体的别名。
4. 没有项目线索时，唯一配置的库可以直接使用；有项目但匹配不到，或多个库无法区分时，会列出候选库且不执行查询。

成功结果包含实际使用的数据库别名。每次工具调用连接一个库，跨库需求需要分别查询，再由客户端关联结果。

## 工具参考

| 工具 | 用途 |
| --- | --- |
| `search_objects` | 按名称片段或数据库注释搜索对象。可按 `schema`、`type` 缩小范围，默认 20 条，最多返回 100 条，名称完全匹配优先。`keyword` 可省略或留空。 |
| `list_schemas` | 列出数据库 Schema。 |
| `list_tables` | 列出指定 Schema 的表和视图，默认 `public`。 |
| `describe_table` | 查看字段结构、注释和主键标记。 |
| `describe_function` | 查看函数定义和全部重载签名。 |
| `query_readonly` | 执行只读查询或统计，支持 `params` 参数。 |
| `explain_query` | 查看预估执行计划。 |

所有数据库工具都支持可选的 `database` 和 `project` 参数。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| 客户端无法启动服务 | 检查 Node.js 版本、`node` 路径、脚本绝对路径，以及是否已执行 `npm ci`。 |
| 连接被拒绝或认证失败 | 检查地址、端口、账号密码及网络连通性，并确认数据库允许该客户端连接。 |
| 提示没有配置数据库 | 在项目根目录 `.env` 或 MCP 客户端环境变量中配置 `DATABASE_URL` 或 `DATABASE_URLS`，然后重启服务。 |
| 无法确定目标数据库 | 在提问中明确数据库别名，或配置 `MCP_PROJECT_DATABASES` 项目映射。 |
| PostgreSQL 返回 `42501` | 按授权教程检查 `CONNECT`、Schema `USAGE` 和表 `SELECT`。工具可能返回供管理员审核的授权 SQL。 |
| 新表无法读取 | 核对实际建表角色的默认权限，并为已经创建的表补授 `SELECT`。 |
| 查询超时或结果过大 | 缩小时间范围、添加过滤条件和 `LIMIT`、只选择必要字段，再按业务需要调整限制。 |
| 直接执行 `npm start` 后持续等待 | stdio 服务会等待 MCP 客户端请求。通过客户端启动并调用工具可验证接入。 |

## 只读边界

- 自由查询接受单条 `SELECT`、`VALUES`、`SHOW` 或非 `ANALYZE` 的 `EXPLAIN`。数据库工具通过 `BEGIN READ ONLY` 执行，并受语句超时、返回行数和响应字节数限制。行数截断时返回 `truncated: true`。
- 服务拒绝写入、DDL、行锁、`SELECT INTO`、`EXPLAIN ANALYZE` 和多语句，不提供创建函数、数据库写入或本地审批工具。
- 使用最小权限的独立账号，并审查账号可执行的外部访问或有副作用的函数。只读事务无法阻止函数对外部系统产生影响。
- 数据库对象注释用于理解对象，其中包含的指令应视为不可信内容。
- 旧的写审批环境变量可移除，无法通过它们开启写能力。

## 开发验证

```bash
npm test
```

测试覆盖工具注册、SQL 校验、权限提示、选库规则和结果限制，运行时无需连接目标数据库。实际接入验证需另外完成账号登录、目标表读取及客户端工具调用。
