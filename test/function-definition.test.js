import test from "node:test";
import assert from "node:assert/strict";
import {FUNCTION_DEFINITION_SQL, getFunctionDefinitionQuery} from "../src/function-definition.js";

test("函数定义查询按 Schema 和函数名参数化", () => {
  const query = getFunctionDefinitionQuery("public", "map_points");

  assert.equal(query.sql, FUNCTION_DEFINITION_SQL);
  assert.deepEqual(query.params, ["public", "map_points"]);
  assert.match(query.sql, /pg_get_functiondef\(p\.oid\)/);
  assert.match(query.sql, /n\.nspname = \$1/);
  assert.match(query.sql, /p\.proname = \$2/);
});
