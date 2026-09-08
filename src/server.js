import {McpServer} from "@modelcontextprotocol/server";
import {serveStdio} from "@modelcontextprotocol/server/stdio";
import pg from "pg";
import Cursor from "pg-cursor";
import * as z from "zod/v4";
import {config} from "./config.js";
import {
    consumeApprovedWriteRequest,
    createWriteRequest,
    formatApprovalInstruction,
    markWriteResult
} from "./approval-store.js";
import {assertCreateFunctionSql, assertReadOnlySql} from "./sql-policy.js";
import {buildReadPermissionSql} from "./read-permission.js";
import {closeCursor, readCursorRows} from "./read-cursor.js";
import {formatQueryResult} from "./result-limit.js";
import {requireDatabase} from "./database-selection.js";
import {getFunctionDefinitionQuery} from "./function-definition.js";

const { Pool } = pg;
const valueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const databaseSchema = z.string().min(1).max(63).optional()
  .describe("必填。目标数据库名称，对应 DATABASE_URLS 中的键；即使单库配置也须明确传入 default。");
const pools = new Map();

function createServer() {
  const server = new McpServer({
    name: "postgres-safe-mcp",
    version: "1.0.8"
  }, {
    instructions: [
      "这是一个 PostgreSQL 数据库操作工具集，默认采用对话优先策略。用户仅咨询数据库设计、SQL 写法、故障分析、优化建议或要求生成 SQL 时，直接在对话中回答，不要调用任何数据库工具。",
      "只有用户明确需要读取当前数据库中的实时 Schema、表结构、业务数据、统计结果或执行计划时，才调用只读工具。不要因为用户提到数据库、表名或 SQL 就自动查询。",
      "读取实时信息时优先使用最窄的专用结构查询工具；只有专用工具无法满足时才使用 query_readonly。大表查询应添加精确 WHERE 条件和 LIMIT，避免无条件 SELECT *。",
      "只读查询遇到 PostgreSQL 42501 权限不足时，结果会附带仅授予查询权限的 GRANT 建议 SQL。该 SQL 仅供 DBA 审核，不会由此服务自动执行。",
      "用户提出写操作需求时，先在对话中说明影响范围、风险和建议 SQL；除非用户明确要求提交本地审批并执行写入，否则不要调用 request_write_approval。该工具只创建审批文件，不会执行 SQL。",
      config.writeApprovalEnabled
        ? "除 CREATE FUNCTION 外，只有用户已明确请求写入、已创建审批请求且已在本机终端批准后，才能调用 execute_approved_write。不要使用此服务直接执行 INSERT、UPDATE、DELETE、ALTER、DROP、TRUNCATE 等修改。"
        : "本实例默认不发布写操作审批工具。需要恢复审批流程时，将 MCP_WRITE_APPROVAL_ENABLED 设置为 true 后重启 MCP 客户端。",
      "create_function 仅适用于创建此前不存在的 PostgreSQL 函数。不要用它替换、修改或删除已有函数；CREATE OR REPLACE FUNCTION 会被拒绝。",
      "查询结果会受超时、最大返回行数和最大响应字节数限制。",
      "所有数据库工具必须明确传入 database 选择目标连接；缺少该参数时不会查询、写入或创建审批文件。一次调用只会连接一个数据库；跨库数据请分别查询后在客户端关联。",
      "当用户自然语言同时给出参考数据库和目标数据库时，自行识别两者角色。例如“V3 在 catches，参考函数在 tide”：先用 describe_function 在 tide 读取参考定义，分析并生成新 SQL；用户只要求代码时，不要对 catches 执行写操作；只有用户明确要求创建或执行时，才用 create_function 且 database 必须为 catches。参考库不能被当作写入目标库。"
    ].join("\n")
  });

  server.registerTool(
    "list_schemas",
    {
      title: "列出数据库 Schema",
      description: "当需要了解数据库有哪些业务 Schema，或尚不知道表所属 Schema 时调用。返回全部非系统 Schema，只读；若已知 Schema，不要为单表查询重复调用。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: z.object({ database: databaseSchema })
    },
    async ({ database }) => queryTool(
      `SELECT schema_name
       FROM information_schema.schemata
       WHERE schema_name NOT IN ('pg_catalog', 'information_schema')
         AND schema_name NOT LIKE 'pg_toast%'
       ORDER BY schema_name`,
      [],
      database
    )
  );

  server.registerTool(
    "list_tables",
    {
      title: "列出 Schema 中的表和视图",
      description: "当已知或需要确认某个 Schema 内有哪些表、视图时调用。调用 describe_table 前可先用此工具定位对象；不会返回字段定义或业务数据，只读。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: z.object({
        schema: z.string().min(1).max(63).default("public")
          .describe("目标 Schema 名称；未提供时查询 public。"),
        database: databaseSchema
      })
    },
    async ({ schema, database }) => queryTool(
      `SELECT table_name, table_type
       FROM information_schema.tables
       WHERE table_schema = $1
       ORDER BY table_type, table_name`,
      [schema],
      database
    )
  );

  server.registerTool(
    "describe_table",
    {
      title: "查看表结构",
      description: "当需要确认表的字段名、数据类型、是否可空、默认值或主键字段后再编写 SQL 时调用。仅返回元数据，不读取表中的业务记录；只读。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: z.object({
        schema: z.string().min(1).max(63).default("public")
          .describe("表所在的 Schema 名称；未提供时使用 public。"),
        table: z.string().min(1).max(63)
          .describe("要查看结构的表名或视图名。"),
        database: databaseSchema
      })
    },
    async ({ schema, table, database }) => queryTool(
      `SELECT
         c.column_name,
         c.data_type,
         c.udt_name,
         c.is_nullable,
         c.column_default,
         EXISTS (
           SELECT 1
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name
            AND tc.table_schema = kcu.table_schema
           WHERE tc.constraint_type = 'PRIMARY KEY'
             AND kcu.table_schema = c.table_schema
             AND kcu.table_name = c.table_name
             AND kcu.column_name = c.column_name
         ) AS is_primary_key
       FROM information_schema.columns c
       WHERE c.table_schema = $1 AND c.table_name = $2
       ORDER BY c.ordinal_position`,
      [schema, table],
      database
    )
  );

  server.registerTool(
    "query_readonly",
    {
      title: "执行只读 SQL 查询",
      description: "仅当用户明确要求读取当前数据库中的业务数据、聚合统计或会话配置，且专用结构工具无法满足时调用。不要用于解释 SQL、生成 SQL 或一般技术咨询。仅接受单条 SELECT、VALUES、SHOW 或非 ANALYZE 的 EXPLAIN；拒绝任何写入、DDL、行锁、SELECT INTO、EXPLAIN ANALYZE 和多语句。优先使用参数化 SQL；大表必须添加 WHERE 和 LIMIT。",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: z.object({
        sql: z.string().min(1).max(50_000)
          .describe("一条只读 SQL。值参数请使用 $1、$2 等占位符，不要把不可信输入直接拼接到 SQL 中。"),
        params: z.array(valueSchema).max(100).default([])
          .describe("与 SQL 中 $1、$2 等占位符按顺序对应的标量参数数组。"),
        database: databaseSchema
      })
    },
    async ({ sql, params, database }) => {
      try {
        return await queryTool(assertReadOnlySql(sql), params, database);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "describe_function",
    {
      title: "读取 PostgreSQL 函数定义",
      description: "当用户要求参考、复制、改造或排查某个已有 PostgreSQL 函数时调用。若自然语言同时指出参考库和目标库，先在参考库调用本工具读取完整定义，再由模型修改 SQL；本工具只读，绝不在目标库创建函数。函数重载时会返回同名函数的全部签名和定义。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: z.object({
        schema: z.string().min(1).max(63).default("public")
          .describe("函数所在 Schema；未提供时使用 public。"),
        function: z.string().min(1).max(63)
          .describe("需要读取定义的函数名称，不含 Schema。"),
        database: databaseSchema
      })
    },
    async ({ schema, function: functionName, database }) => {
      const query = getFunctionDefinitionQuery(schema, functionName);
      return queryTool(query.sql, query.params, database);
    }
  );

  server.registerTool(
    "explain_query",
    {
      title: "分析只读查询计划",
      description: "当需要在不实际执行查询的前提下分析 PostgreSQL 预估执行计划、索引使用和成本时调用。传入底层 SELECT、VALUES 或 SHOW，不要自行加入 EXPLAIN；此工具始终禁用 EXPLAIN ANALYZE，因此不会执行目标查询。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: z.object({
        sql: z.string().min(1).max(50_000)
          .describe("需要分析的单条底层只读 SQL，不能以 EXPLAIN 开头。"),
        params: z.array(valueSchema).max(100).default([])
          .describe("与 SQL 占位符按顺序对应的标量参数数组。"),
        database: databaseSchema
      })
    },
    async ({ sql, params, database }) => {
      try {
        const query = assertReadOnlySql(sql);
        if (/^EXPLAIN\b/i.test(query)) {
          throw new Error("请传入底层 SELECT、VALUES 或 SHOW 查询，不要传入 EXPLAIN。");
        }
        return await queryTool(`EXPLAIN (FORMAT JSON, VERBOSE FALSE, COSTS TRUE) ${query}`, params, database);
      } catch (error) {
        return toolError(error);
      }
    }
  );

  if (config.writeApprovalEnabled) {
    server.registerTool(
      "request_write_approval",
      {
        title: "创建写操作审批请求",
        description: "仅当用户明确要求提交本地审批并执行 INSERT、UPDATE、DELETE、非函数 DDL 或其他数据库修改时调用。用户只是咨询、要求生成 SQL 或尚未确认执行时，先在对话中给出影响说明和 SQL 建议，不要自动创建审批请求。该工具只把完整 SQL 和原因写入本地待审批文件，绝不连接数据库或执行 SQL；不要用它执行 SELECT，也不要把它当作已完成写入。",
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        inputSchema: z.object({
          sql: z.string().min(1).max(50_000)
            .describe("一条会修改数据库的完整 SQL。CREATE FUNCTION 请改用 create_function。"),
          reason: z.string().min(3).max(500)
            .describe("说明为什么必须执行该修改、影响对象和预期结果，供本机人工审批。"),
          database: databaseSchema
        })
      },
      async ({ sql, reason, database }) => {
        try {
          const request = await createWriteRequest(sql, reason, requireDatabase(database));
          return textResult(formatApprovalInstruction(request));
        } catch (error) {
          return toolError(error);
        }
      }
    );
  }

  server.registerTool(
    "create_function",
    {
      title: "创建新的 PostgreSQL 函数",
      description: "仅当用户明确要求在指定目标数据库中创建新函数时调用。若用户说“参考 tide 中函数，在 catches 创建 V3”，先用 describe_function 从 tide 读取定义，再只把修改后的 SQL 写入 catches；用户只要求输出代码时不要调用本工具。此工具会立即执行 CREATE FUNCTION，无需本地审批；只允许单条非替换式 CREATE FUNCTION，拒绝 CREATE OR REPLACE，且同名函数存在时会报错并保持原函数不变。修改、替换或删除现有函数应走 request_write_approval。",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: z.object({
        sql: z.string().min(1).max(50_000)
          .describe("一条完整的 CREATE FUNCTION SQL；不能使用 CREATE OR REPLACE，也不能附带第二条 SQL。"),
        database: databaseSchema
      })
    },
    createFunctionTool
  );

  server.registerTool(
    "create_pkg_bill_function",
    {
      title: "创建 PostgreSQL 函数（兼容别名）",
      description: "这是 create_function 的兼容旧名称，行为完全相同。新实现应优先调用 create_function；仅在旧客户端或既有编排依赖此名称时使用。",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: z.object({
        sql: z.string().min(1).max(50_000)
          .describe("一条完整的 CREATE FUNCTION SQL；不能使用 CREATE OR REPLACE，也不能附带第二条 SQL。"),
        database: databaseSchema
      })
    },
    createFunctionTool
  );

  if (config.writeApprovalEnabled) {
    server.registerTool(
    "execute_approved_write",
    {
      title: "执行已批准的一次性写操作",
      description: "仅当 request_write_approval 已创建请求，且用户已在 MCP 外的本机终端执行 npm run approve-write -- <request_id> 批准后调用。该工具会立即执行审批文件中不可更改的完整 SQL，并在一次执行后消费审批记录；未批准、已消费或不存在的请求不得调用。",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      inputSchema: z.object({
        request_id: z.string().uuid()
          .describe("已在本机终端批准且尚未执行过的写操作请求 UUID。"),
        database: databaseSchema
      })
    },
    async ({ request_id: requestId, database }) => {
      let request;
      const startedAt = Date.now();
      try {
        const targetDatabase = requireDatabase(database);
        request = await consumeApprovedWriteRequest(requestId);
        if (request.database !== targetDatabase) {
          throw new Error(`审批请求属于数据库 ${request.database}，不能使用 ${targetDatabase} 执行。`);
        }
        const result = await executeWrite(request.sql, targetDatabase);
        await markWriteResult(requestId, {
          status: "succeeded",
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAt,
          rowCount: result.rowCount ?? null,
          command: result.command
        });
        return textResult(JSON.stringify({
          requestId,
          status: "succeeded",
          command: result.command,
          rowCount: result.rowCount ?? null
        }, null, 2));
      } catch (error) {
        if (request) {
          await markWriteResult(requestId, {
            status: "failed",
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAt,
            error: error.message
          }).catch(() => {});
        }
        return toolError(error);
      }
    }
    );
  }

  return server;
}

async function createFunctionTool({ sql, database }) {
  try {
    const result = await executeWrite(assertCreateFunctionSql(sql), requireDatabase(database));
    return textResult(JSON.stringify({
      status: "succeeded",
      command: result.command,
      rowCount: result.rowCount ?? null
    }, null, 2));
  } catch (error) {
    return toolError(error);
  }
}

async function queryTool(sql, params = [], database) {
  try {
    const targetDatabase = requireDatabase(database);
    const result = await executeReadOnly(sql, params, targetDatabase);
    return textResult(formatQueryResult({
      command: result.command,
      rows: result.rows,
      truncated: result.truncated,
      maxBytes: config.maxResultBytes
    }));
  } catch (error) {
    return toolError(error, { readOnly: true, database, sql });
  }
}

async function executeReadOnly(sql, params, database) {
  const client = await getPool(database).connect();
  let cursor;
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SELECT set_config('statement_timeout', $1, true)", [
      String(config.statementTimeoutMs)
    ]);
    cursor = client.query(new Cursor(sql, params));
    const result = await readCursorRows(cursor, config.maxResultRows);
    await closeCursor(cursor);
    cursor = null;
    await client.query("COMMIT");
    return {
      command: sql.match(/^\s*([A-Za-z]+)/)?.[1]?.toUpperCase() ?? null,
      ...result
    };
  } catch (error) {
    if (cursor) {
      await closeCursor(cursor).catch(() => {});
    }
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function executeWrite(sql, database) {
  const client = await getPool(database).connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('statement_timeout', $1, true)", [
      String(config.statementTimeoutMs)
    ]);
    const result = await client.query(sql);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function getPool(database) {
  const connectionString = config.databaseUrls[database];
  if (!connectionString) {
    const configured = Object.keys(config.databaseUrls);
    if (configured.length === 0) {
      throw new Error("必须设置 DATABASE_URL 或 DATABASE_URLS。");
    }
    throw new Error(`未配置数据库 ${database}。可用数据库：${configured.join(", ")}。`);
  }

  let pool = pools.get(database);
  if (!pool) {
    pool = new Pool({
      connectionString,
      max: 4,
      connectionTimeoutMillis: config.statementTimeoutMs
    });
    pools.set(database, pool);
  }
  return pool;
}

function textResult(text) {
  return { content: [{ type: "text", text }] };
}

function toolError(error, context) {
  const permissionSql = context?.readOnly
    ? buildReadPermissionSql(error, config.databaseUrls[context.database], context.sql)
    : null;
  if (permissionSql) {
    return {
      content: [{
        type: "text",
        text: [
          `错误：${error.message}`,
          "",
          "检测到当前查询账号缺少只读权限。以下 SQL 仅用于授权查询权限，请交由 DBA 审核后执行；MCP 不会自动执行：",
          permissionSql
        ].join("\n")
      }],
      isError: true
    };
  }
  return {
    content: [{ type: "text", text: `错误：${error.message}` }],
    isError: true
  };
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

async function shutdown() {
  await Promise.all([...pools.values()].map((pool) => pool.end().catch(() => {})));
  process.exit(0);
}

console.error("postgres-safe-mcp 正在通过 stdio 启动");
void serveStdio(createServer);
