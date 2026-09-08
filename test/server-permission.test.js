import test from "node:test";
import assert from "node:assert/strict";
import {buildReadPermissionSql} from "../src/read-permission.js";

test("权限不足时生成精确的只读授权 SQL", async () => {
  assert.equal(
    buildReadPermissionSql(
      { code: "42501", schema: "reporting", table: "orders" },
      "postgresql://ai_reader:secret@127.0.0.1:5432/app"
    ),
    'GRANT USAGE ON SCHEMA "reporting" TO "ai_reader";\nGRANT SELECT ON TABLE "reporting"."orders" TO "ai_reader";'
  );
});

test("列权限和数据库连接权限只生成查询相关授权", () => {
  assert.equal(
    buildReadPermissionSql(
      { code: "42501", column: "email", message: 'permission denied for table "users"' },
      "postgresql://reader@localhost/app"
    ),
    'GRANT SELECT ("email") ON TABLE "users" TO "reader";'
  );
  assert.equal(
    buildReadPermissionSql(
      { code: "42501", message: 'permission denied for database "app"' },
      "postgresql://reader@localhost/app"
    ),
    'GRANT CONNECT ON DATABASE "app" TO "reader";'
  );
});

test("缺少 PostgreSQL 诊断字段时从只读 SQL 提取对象", () => {
  assert.equal(
    buildReadPermissionSql(
      { code: "42501", message: "permission denied for table orders" },
      "postgresql://reader@localhost/app",
      "SELECT id FROM reporting.orders WHERE id = $1"
    ),
    'GRANT USAGE ON SCHEMA "reporting" TO "reader";\nGRANT SELECT ON TABLE "reporting"."orders" TO "reader";'
  );
});

test("非权限错误不生成授权 SQL", () => {
  assert.equal(
    buildReadPermissionSql({ code: "42P01", message: 'relation "missing" does not exist' }, "postgresql://reader@localhost/app"),
    null
  );
});
