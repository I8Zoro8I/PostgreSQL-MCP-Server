import test from "node:test";
import assert from "node:assert/strict";
import {execFile as execFileCallback} from "node:child_process";
import path from "node:path";
import {promisify} from "node:util";

const execFile = promisify(execFileCallback);

test("从任意工作目录启动时仍读取项目根目录 .env", async () => {
  const configPath = path.resolve("src/config.js");
  const { DATABASE_URL, DATABASE_URLS, MCP_APPROVAL_DIR, ...env } = process.env;
  const { stdout } = await execFile(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { config } from ${JSON.stringify(configPath)}; console.log(config.approvalDir);`
    ],
    { cwd: "/", env }
  );

  assert.equal(
    stdout.trim(),
    path.resolve("src/data/approvals")
  );
});

test("DATABASE_URL 保持兼容并映射为默认数据库", async () => {
  const configPath = path.resolve("src/config.js");
  const { stdout } = await execFile(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { config } from ${JSON.stringify(configPath)}; console.log(JSON.stringify(config.databaseUrls));`
    ],
    {
      cwd: "/",
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://reader@example.com:5432/legacy",
        DATABASE_URLS: ""
      }
    }
  );

  assert.deepEqual(JSON.parse(stdout), {
    default: "postgresql://reader@example.com:5432/legacy"
  });
});

test("DATABASE_URLS 支持多个命名数据库", async () => {
  const configPath = path.resolve("src/config.js");
  const databaseUrls = JSON.stringify({
    orders: "postgresql://reader@example.com:5432/orders",
    users: "postgresql://reader@example.com:5432/users"
  });
  const { stdout } = await execFile(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { config } from ${JSON.stringify(configPath)}; console.log(JSON.stringify(config.databaseUrls));`
    ],
    { cwd: "/", env: { ...process.env, DATABASE_URL: "", DATABASE_URLS: databaseUrls } }
  );

  assert.deepEqual(JSON.parse(stdout), JSON.parse(databaseUrls));
});

test("写操作审批工具默认关闭且可显式开启", async () => {
  const configPath = path.resolve("src/config.js");
  const args = [
    "--input-type=module",
    "--eval",
    `import { config } from ${JSON.stringify(configPath)}; console.log(config.writeApprovalEnabled);`
  ];

  const { stdout: defaultStdout } = await execFile(
    process.execPath,
    args,
    { cwd: "/", env: { ...process.env, MCP_WRITE_APPROVAL_ENABLED: "" } }
  );
  assert.equal(defaultStdout.trim(), "false");

  const { stdout: enabledStdout } = await execFile(
    process.execPath,
    args,
    { cwd: "/", env: { ...process.env, MCP_WRITE_APPROVAL_ENABLED: "true" } }
  );
  assert.equal(enabledStdout.trim(), "true");
});

test("响应字节上限支持默认值和显式配置", async () => {
  const configPath = path.resolve("src/config.js");
  const args = [
    "--input-type=module",
    "--eval",
    `import { config } from ${JSON.stringify(configPath)}; console.log(config.maxResultBytes);`
  ];
  const baseEnv = {
    ...process.env,
    DATABASE_URL: "postgresql://reader@example.com:5432/legacy",
    DATABASE_URLS: ""
  };

  const { stdout: defaultStdout } = await execFile(
    process.execPath,
    args,
    { cwd: "/", env: { ...baseEnv, MCP_MAX_RESULT_BYTES: "" } }
  );
  assert.equal(defaultStdout.trim(), "1048576");

  const { stdout: configuredStdout } = await execFile(
    process.execPath,
    args,
    { cwd: "/", env: { ...baseEnv, MCP_MAX_RESULT_BYTES: "2048" } }
  );
  assert.equal(configuredStdout.trim(), "2048");
});
