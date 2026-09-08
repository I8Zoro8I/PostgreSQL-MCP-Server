import dotenv from "dotenv";
import {fileURLToPath} from "node:url";
import path from "node:path";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

dotenv.config({ path: path.join(projectRoot, ".env"), quiet: true });

function parsePositiveInt(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === "") {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} 必须是正整数。`);
  }
  return parsed;
}

function parseBoolean(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === "") {
    return fallback;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  throw new Error(`${name} 必须是 true 或 false。`);
}

function parseDatabaseUrls() {
  const configured = process.env.DATABASE_URLS;
  if (configured === undefined || configured === "") {
    return process.env.DATABASE_URL ? { default: process.env.DATABASE_URL } : {};
  }

  let parsed;
  try {
    parsed = JSON.parse(configured);
  } catch {
    throw new Error("DATABASE_URLS 必须是 JSON 对象，格式例如：{\"orders\":\"postgresql://...\"}。");
  }

  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    throw new Error("DATABASE_URLS 必须是库名到 PostgreSQL 连接字符串的 JSON 对象。");
  }

  const databaseUrls = {};
  for (const [name, url] of Object.entries(parsed)) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(name)) {
      throw new Error(`DATABASE_URLS 中的库名不合法：${name}。`);
    }
    if (typeof url !== "string" || url.trim() === "") {
      throw new Error(`DATABASE_URLS.${name} 必须是非空 PostgreSQL 连接字符串。`);
    }
    databaseUrls[name] = url;
  }

  if (Object.keys(databaseUrls).length === 0) {
    throw new Error("DATABASE_URLS 至少需要配置一个数据库连接。");
  }
  return databaseUrls;
}

export const config = {
  databaseUrls: parseDatabaseUrls(),
  statementTimeoutMs: parsePositiveInt("MCP_STATEMENT_TIMEOUT_MS", 10_000),
  maxResultRows: parsePositiveInt("MCP_MAX_RESULT_ROWS", 100),
  maxResultBytes: parsePositiveInt("MCP_MAX_RESULT_BYTES", 1_048_576),
  writeApprovalEnabled: parseBoolean("MCP_WRITE_APPROVAL_ENABLED", false),
  approvalDir: path.resolve(projectRoot, process.env.MCP_APPROVAL_DIR ?? "data/approvals")
};
