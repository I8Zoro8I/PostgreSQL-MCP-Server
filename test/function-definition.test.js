import test from "node:test";
import assert from "node:assert/strict";
import {FUNCTION_DEFINITION_SQL, getFunctionDefinitionQuery} from "../src/function-definition.js";

test("函数定义查询按 Schema 和函数名参数化", () => {
  const query = getFunctionDefinitionQuery("public", "map_points");

  assert.equal(query.sql, FUNCTION_DEFINITION_SQL);
  assert.deepEqual(query.params, ["public", "map_points", null]);
  assert.match(query.sql, /pg_get_functiondef\(p\.oid\)/);
  assert.match(query.sql, /n\.nspname = \$1/);
  assert.match(query.sql, /p\.proname = \$2/);
});

test("支持精确参数类型及无参数函数，不拼接用户输入", () => {
  assert.deepEqual(getFunctionDefinitionQuery("pkg_user", "login", "json").params, ["pkg_user", "login", "json"]);
  assert.deepEqual(getFunctionDefinitionQuery("pkg_user", "login", "").params, ["pkg_user", "login", ""]);
  assert.match(FUNCTION_DEFINITION_SQL, /to_regprocedure/);
});
