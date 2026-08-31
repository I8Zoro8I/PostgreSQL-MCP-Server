import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { assertMutationSql } from "./sql-policy.js";

const PENDING_DIR = "pending";
const APPROVED_DIR = "approved";
const CONSUMED_DIR = "consumed";

export async function createWriteRequest(sql, reason, database = "default") {
  const normalizedSql = assertMutationSql(sql);
  await ensureApprovalDirs();

  const id = crypto.randomUUID();
  const request = {
    id,
    state: "pending",
    createdAt: new Date().toISOString(),
    sql: normalizedSql,
    sqlSha256: sha256(normalizedSql),
    reason: reason?.trim() || null,
    database
  };

  await writeJsonExclusive(requestPath(PENDING_DIR, id), request);
  return request;
}

export async function approveWriteRequest(id) {
  assertRequestId(id);
  await ensureApprovalDirs();

  const pendingPath = requestPath(PENDING_DIR, id);
  const request = await readJson(pendingPath);
  if (request.state !== "pending") {
    throw new Error(`请求 ${id} 当前不是待审批状态。`);
  }

  const approved = {
    ...request,
    state: "approved",
    approvedAt: new Date().toISOString()
  };
  await writeJsonExclusive(requestPath(APPROVED_DIR, id), approved);
  await fs.unlink(pendingPath);
  return approved;
}

export async function consumeApprovedWriteRequest(id) {
  assertRequestId(id);
  await ensureApprovalDirs();

  const approvedPath = requestPath(APPROVED_DIR, id);
  const request = await readJson(approvedPath);
  if (request.state !== "approved") {
    throw new Error(`请求 ${id} 当前不是已审批状态。`);
  }
  if (sha256(request.sql) !== request.sqlSha256) {
    throw new Error(`请求 ${id} 未通过完整性校验。`);
  }

  const consumed = {
    ...request,
    state: "consumed",
    consumedAt: new Date().toISOString()
  };
  await writeJsonExclusive(requestPath(CONSUMED_DIR, id), consumed);
  await fs.unlink(approvedPath);
  return consumed;
}

export async function markWriteResult(id, result) {
  assertRequestId(id);
  const file = requestPath(CONSUMED_DIR, id);
  const request = await readJson(file);
  await fs.writeFile(
    file,
    `${JSON.stringify({ ...request, execution: result }, null, 2)}\n`,
    { mode: 0o600 }
  );
}

export function formatApprovalInstruction(request) {
  return [
    `已创建写操作请求：${request.id}`,
    `目标数据库：${request.database ?? "default"}`,
    `SHA-256: ${request.sqlSha256}`,
    "请在待审批文件中检查完整 SQL，再在本机执行批准命令：",
    `npm run approve-write -- ${request.id}`,
    "批准后，使用该请求 ID 调用 execute_approved_write。每次审批仅能使用一次。"
  ].join("\n");
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function requestPath(state, id) {
  return path.join(config.approvalDir, state, `${id}.json`);
}

async function ensureApprovalDirs() {
  await Promise.all(
    [PENDING_DIR, APPROVED_DIR, CONSUMED_DIR].map((state) =>
      fs.mkdir(path.join(config.approvalDir, state), { recursive: true, mode: 0o700 })
    )
  );
}

async function writeJsonExclusive(file, payload) {
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
    flag: "wx"
  });
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new Error("未在预期状态目录中找到审批请求。");
    }
    throw error;
  }
}

function assertRequestId(id) {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) {
    throw new Error("审批请求 ID 无效。");
  }
}
