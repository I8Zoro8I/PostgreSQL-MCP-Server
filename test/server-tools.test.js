import test from "node:test";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {fileURLToPath} from "node:url";

test("stdio 只发布只读工具，即使设置旧的写审批开关", async () => {
  const requests = [
    {id: 1, method: "initialize", params: {protocolVersion: "2025-11-25", capabilities: {}, clientInfo: {name: "test", version: "1"}}},
    {method: "notifications/initialized"},
    {id: 2, method: "tools/list"},
    {id: 3, method: "tools/call", params: {name: "list_schemas", arguments: {project: "unknown"}}},
    {id: 4, method: "tools/call", params: {name: "search_objects", arguments: {keyword: " ", limit: 101, project: "unknown"}}},
    {id: 5, method: "tools/call", params: {name: "inspect_dependencies", arguments: {type: "function", name: "login", project: "unknown"}}},
    {id: 6, method: "tools/call", params: {name: "search_function_source", arguments: {includes: [], project: "unknown"}}},
    {id: 7, method: "tools/call", params: {name: "find_tables_by_columns", arguments: {includes: ["id"], limit: 101, project: "unknown"}}},
    {id: 8, method: "tools/call", params: {name: "inspect_dependencies", arguments: {type: "function", name: "login", argumentTypes: "", project: "unknown"}}}
  ];
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [fileURLToPath(new URL("../src/server.js", import.meta.url))], {
      timeout: 5000,
      env: {...process.env, DATABASE_URLS: '{"gofishing":"unused","tide":"unused"}', MCP_PROJECT_DATABASES: "{}", MCP_WRITE_APPROVAL_ENABLED: "true"}
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin.end(requests.map((request) => JSON.stringify({jsonrpc: "2.0", ...request})).join("\n") + "\n");
  });
  const messages = stdout.trim().split("\n").map((line) => JSON.parse(line));
  const {instructions} = messages.find((message) => message.id === 1).result;
  assert.match(instructions, /根据任务自行决定是否调用/);
  assert.match(instructions, /从当前项目上下文提取项目名/);
  const tools = messages.find((message) => message.id === 2).result.tools;
  assert.deepEqual(tools.map(({name}) => name).sort(), [
    "describe_function", "describe_table", "explain_query", "find_tables_by_columns", "inspect_dependencies", "list_active_queries", "list_schemas", "list_tables", "query_readonly", "search_function_source", "search_objects"
  ]);
  const searchObjects = tools.find(({name}) => name === "search_objects");
  assert.ok(!searchObjects.inputSchema.required?.includes("keyword"));
  assert.ok(searchObjects.inputSchema.properties.limit.maximum > 100);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.ok(!tool.inputSchema.required?.includes("database"));
  }
  for (const id of [5, 6, 7]) {
    const message = messages.find((message) => message.id === id);
    assert.ok(message.error || message.result?.isError);
    assert.doesNotMatch(JSON.stringify(message), /可用数据库/);
  }
  assert.match(JSON.stringify(messages.find((message) => message.id === 8)), /可用数据库/);
  const unknownProject = messages.find((message) => message.id === 3).result;
  assert.ok(unknownProject.isError);
  assert.match(unknownProject.content[0].text, /可用数据库：gofishing, tide/);
  const normalizedSearch = messages.find((message) => message.id === 4).result;
  assert.ok(normalizedSearch.isError);
  assert.match(normalizedSearch.content[0].text, /可用数据库：gofishing, tide/);
});
