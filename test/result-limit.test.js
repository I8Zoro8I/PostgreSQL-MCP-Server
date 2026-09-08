import test from "node:test";
import assert from "node:assert/strict";
import {formatQueryResult} from "../src/result-limit.js";

test("查询结果未超过响应字节上限时返回完整 JSON", () => {
  const text = formatQueryResult({
    command: "SELECT",
    rows: [{ name: "中文" }],
    truncated: false,
    maxBytes: 1024
  });

  assert.deepEqual(JSON.parse(text), {
    command: "SELECT",
    rowCount: 1,
    returnedRows: 1,
    truncated: false,
    rows: [{ name: "中文" }]
  });
});

test("查询结果超过响应字节上限时拒绝返回部分内容", () => {
  assert.throws(
    () => formatQueryResult({
      command: "SELECT",
      rows: [{ payload: "x".repeat(100) }],
      truncated: false,
      maxBytes: 20
    }),
    /MCP_MAX_RESULT_BYTES=20/
  );
});
