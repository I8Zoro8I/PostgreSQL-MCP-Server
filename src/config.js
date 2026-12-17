import dotenv from "dotenv";
import {fileURLToPath} from "node:url";
import path from "node:path";
import {normalizeProjectName} from "./database-selection.js";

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

  const databaseUrls = Object.create(null);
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

function parseProjectDatabases() {
  const configured = process.env.MCP_PROJECT_DATABASES;
  if (configured === undefined || configured.trim() === "") {
    return {};
  }

  let parsed;
  try {
    parsed = JSON.parse(configured);
  } catch {
    throw new Error("MCP_PROJECT_DATABASES 必须是项目名到数据库名的 JSON 对象。");
  }

  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    throw new Error("MCP_PROJECT_DATABASES 必须是项目名到数据库名的 JSON 对象。");
  }

  const projectDatabases = Object.create(null);
  for (const [project, database] of Object.entries(parsed)) {
    if (typeof database !== "string" || database.trim() === "") {
      throw new Error(`MCP_PROJECT_DATABASES.${project} 必须是非空数据库名称。`);
    }
    const normalized = normalizeProjectName(project);
    if (!normalized || Object.hasOwn(projectDatabases, normalized)) {
      throw new Error(`MCP_PROJECT_DATABASES 项目名为空或重复：${project}。`);
    }
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(database.trim())) {
      throw new Error(`MCP_PROJECT_DATABASES.${project} 必须是合法的 DATABASE_URLS 数据库名称。`);
    }
    projectDatabases[normalized] = database.trim();
  }
  return projectDatabases;
}

export const config = {
  projectRoot,
  databaseUrls: parseDatabaseUrls(),
  projectDatabases: parseProjectDatabases(),
  projectName: process.env.MCP_PROJECT_NAME?.trim() || null,
  statementTimeoutMs: parsePositiveInt("MCP_STATEMENT_TIMEOUT_MS", 10_000),
  maxResultRows: parsePositiveInt("MCP_MAX_RESULT_ROWS", 100),
  maxResultBytes: parsePositiveInt("MCP_MAX_RESULT_BYTES", 1_048_576)
};
