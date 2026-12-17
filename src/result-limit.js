export function formatQueryResult({ command, rows, truncated, maxBytes, database }) {
  const payload = {
    database,
    command,
    rowCount: rows.length,
    returnedRows: rows.length,
    truncated,
    rows
  };
  const text = JSON.stringify(payload, null, 2);
  const byteLength = Buffer.byteLength(text, "utf8");

  if (byteLength > maxBytes) {
    throw new Error(
      `查询结果序列化后为 ${byteLength} 字节，超过 MCP_MAX_RESULT_BYTES=${maxBytes} 的响应上限。请缩小 SELECT 字段、添加 WHERE 条件或降低 LIMIT。`
    );
  }

  return text;
}
