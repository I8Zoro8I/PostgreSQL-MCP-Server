import test from "node:test";
import assert from "node:assert/strict";
import {
  assertMutationSql,
  assertCreateFunctionSql,
  assertReadOnlySql
} from "../src/sql-policy.js";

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

test("审批流程仅接收修改类 SQL", () => {
  assert.equal(assertMutationSql("UPDATE observations SET name = 'x' WHERE id = 1"), "UPDATE observations SET name = 'x' WHERE id = 1");
  assert.throws(() => assertMutationSql("SELECT 1"), /会修改数据库/);
});

test("直通创建允许任意 Schema 下的新函数", () => {
  const sql = "CREATE FUNCTION public.demo(p_value integer) RETURNS integer LANGUAGE sql AS $$ SELECT p_value $$;";
  assert.equal(assertCreateFunctionSql(sql), sql.slice(0, -1));
  assert.throws(
    () => assertCreateFunctionSql(
      "CREATE OR REPLACE FUNCTION other_schema.demo() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$"
    ),
    /不允许 CREATE OR REPLACE/
  );
  assert.throws(
    () => assertCreateFunctionSql("CREATE TABLE public.demo (id integer)"),
    /仅允许 CREATE FUNCTION/
  );
});
