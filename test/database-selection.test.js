import test from "node:test";
import assert from "node:assert/strict";
import {requireDatabase} from "../src/database-selection.js";

test("未指定目标数据库时拒绝执行", () => {
  assert.throws(
    () => requireDatabase(undefined),
    /请先告知目标数据库/
  );
  assert.throws(
    () => requireDatabase("  "),
    /请先告知目标数据库/
  );
});

test("明确指定数据库时保留原名称", () => {
  assert.equal(requireDatabase("orders"), "orders");
  assert.equal(requireDatabase("default"), "default");
});
