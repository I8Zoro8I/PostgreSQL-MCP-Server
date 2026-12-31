import test from "node:test";
import assert from "node:assert/strict";
import {assertReadOnlySql} from "../src/sql-policy.js";

test("允许普通 SELECT 查询", () => {
  assert.equal(assertReadOnlySql("SELECT * FROM observations LIMIT 5;"), "SELECT * FROM observations LIMIT 5");
});

test("只读工具拒绝修改类 SQL", () => {
  assert.throws(() => assertReadOnlySql("UPDATE observations SET name = 'x'"), /仅允许 SELECT/);
});

test("拒绝行锁和 SELECT INTO", () => {
  assert.throws(() => assertReadOnlySql("SELECT * FROM observations FOR UPDATE"), /带行锁/);
  assert.throws(() => assertReadOnlySql("SELECT * INTO archive FROM observations"), /SELECT INTO/);
});

test("即使包含字符串字面量也拒绝多条语句", () => {
  assert.throws(() => assertReadOnlySql("SELECT ';'; DELETE FROM observations"), /仅允许执行一条/);
  assert.equal(assertReadOnlySql("SELECT ';' AS punctuation"), "SELECT ';' AS punctuation");
});

test("拒绝 EXPLAIN ANALYZE", () => {
  assert.throws(() => assertReadOnlySql("EXPLAIN ANALYZE SELECT 1"), /不允许 EXPLAIN ANALYZE/);
  assert.throws(() => assertReadOnlySql("EXPLAIN (ANALYZE true) SELECT 1"), /不允许 EXPLAIN ANALYZE/);
});

test("只读工具拒绝 CREATE FUNCTION", () => {
  assert.throws(
    () => assertReadOnlySql("CREATE FUNCTION public.demo() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$"),
    /仅允许 SELECT/
  );
});


test("拒绝通过 SELECT 或 VALUES 调用会话管理函数", () => {
  for (const sql of ["SELECT pg_cancel_backend(123)", 'SELECT pg_catalog."pg_terminate_backend"(123)', "VALUES (pg_cancel_backend(123))"]) {
    assert.throws(() => assertReadOnlySql(sql), /取消查询或终止数据库会话/);
  }
});
