const READ_ONLY_PREFIXES = new Set(["SELECT", "VALUES", "SHOW", "EXPLAIN"]);
const MUTATING_PREFIXES = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "MERGE",
  "CREATE",
  "ALTER",
  "DROP",
  "TRUNCATE",
  "GRANT",
  "REVOKE",
  "COMMENT",
  "VACUUM",
  "ANALYZE",
  "REINDEX",
  "CLUSTER",
  "CALL",
  "DO",
  "COPY",
  "LOCK"
]);

export function normalizeSql(sql) {
  if (typeof sql !== "string") {
    throw new Error("SQL 必须是字符串。");
  }

  const normalized = sql.trim().replace(/;\s*$/, "").trim();
  if (!normalized) {
    throw new Error("SQL 不能为空。");
  }
  if (containsMultipleStatements(normalized)) {
    throw new Error("仅允许执行一条 SQL 语句。");
  }
  return normalized;
}

export function assertReadOnlySql(sql) {
  const normalized = normalizeSql(sql);
  const keyword = firstKeyword(normalized);

  if (!READ_ONLY_PREFIXES.has(keyword)) {
    throw new Error(
      "query_readonly 仅允许 SELECT、VALUES、SHOW 和 EXPLAIN 语句。"
    );
  }

  if (keyword === "SELECT" && /\b(?:INTO|FOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE))\b/i.test(normalized)) {
    throw new Error("不允许使用 SELECT INTO 或带行锁的 SELECT 语句。");
  }
  if (keyword === "EXPLAIN" && /\bANALYZE\b/i.test(normalized)) {
    throw new Error("不允许 EXPLAIN ANALYZE，因为它会实际执行查询。");
  }

  return normalized;
}

export function assertMutationSql(sql) {
  const normalized = normalizeSql(sql);
  const keyword = firstKeyword(normalized);

  if (!MUTATING_PREFIXES.has(keyword)) {
    throw new Error("审批请求必须包含一条会修改数据库的 SQL 语句。");
  }
  return normalized;
}

export function assertCreateFunctionSql(sql) {
  const normalized = normalizeSql(sql);

  if (/^CREATE\s+OR\s+REPLACE\b/i.test(normalized)) {
    throw new Error("create_function 不允许 CREATE OR REPLACE，禁止覆盖已有函数。");
  }
  if (!/^CREATE\s+FUNCTION\b/i.test(normalized)) {
    throw new Error("create_function 仅允许 CREATE FUNCTION 语句。");
  }

  return normalized;
}

function firstKeyword(sql) {
  const match = sql.match(/^([a-zA-Z]+)/);
  if (!match) {
    throw new Error("无法识别 SQL 语句类型。");
  }
  return match[1].toUpperCase();
}

function containsMultipleStatements(sql) {
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  let dollarTag = null;

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (dollarTag) {
      if (sql.startsWith(dollarTag, index)) {
        index += dollarTag.length - 1;
        dollarTag = null;
      }
      continue;
    }
    if (quote) {
      if (char === quote) {
        if (quote === "'" && next === "'") {
          index += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "-" && next === "-") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "$") {
      const tag = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$/)?.[0] ?? "$$";
      if (sql.startsWith(tag, index)) {
        dollarTag = tag;
        index += tag.length - 1;
        continue;
      }
    }
    if (char === ";") {
      return true;
    }
  }

  if (quote || blockComment || dollarTag) {
    throw new Error("SQL 中存在未闭合的字符串或注释。");
  }
  return false;
}
