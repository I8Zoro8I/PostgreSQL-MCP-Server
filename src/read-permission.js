export function buildReadPermissionSql(error, connectionString, sql = "") {
  if (error?.code !== "42501") {
    return null;
  }

  const role = getDatabaseRole(connectionString);
  const relation = findRelation(sql);
  const schema = error.schema ?? matchPermissionTarget(error.message, "schema") ?? relation?.schema;
  const table = error.table ?? matchPermissionTarget(error.message, "table") ?? relation?.table;
  const column = error.column ?? matchPermissionTarget(error.message, "column");
  const database = matchPermissionTarget(error.message, "database");
  const statements = [];

  if (database) {
    statements.push(`GRANT CONNECT ON DATABASE ${quoteIdentifier(database)} TO ${quoteIdentifier(role)};`);
  }
  if (schema) {
    statements.push(`GRANT USAGE ON SCHEMA ${quoteIdentifier(schema)} TO ${quoteIdentifier(role)};`);
  }
  if (table) {
    const tableName = schema
      ? `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`
      : quoteIdentifier(table);
    const columns = column ? ` (${quoteIdentifier(column)})` : "";
    statements.push(`GRANT SELECT${columns} ON TABLE ${tableName} TO ${quoteIdentifier(role)};`);
  }

  return statements.length > 0 ? statements.join("\n") : [
    "-- 无法从 PostgreSQL 错误中精确识别对象，请替换占位符后由 DBA 审核：",
    `GRANT USAGE ON SCHEMA "schema_name" TO ${quoteIdentifier(role)};`,
    `GRANT SELECT ON TABLE "schema_name"."table_name" TO ${quoteIdentifier(role)};`
  ].join("\n");
}

function getDatabaseRole(connectionString) {
  try {
    const username = new URL(connectionString).username;
    return username ? decodeURIComponent(username) : "<query_role>";
  } catch {
    return "<query_role>";
  }
}

function matchPermissionTarget(message, objectType) {
  const match = String(message ?? "").match(
    new RegExp(`permission denied for ${objectType} "?([^"\\s]+)"?`, "i")
  );
  return match?.[1] ?? null;
}

function findRelation(sql) {
  const match = String(sql).match(
    /\b(?:FROM|JOIN)\s+(?:(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*))\.)?("([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*))/i
  );
  if (!match) {
    return null;
  }
  return {
    schema: match[1] ?? match[2] ?? null,
    table: match[3] ?? match[4]
  };
}

function quoteIdentifier(identifier) {
  if (!identifier || identifier.startsWith("<")) {
    return `"query_role"`;
  }
  return `"${String(identifier).replaceAll('"', '""')}"`;
}
