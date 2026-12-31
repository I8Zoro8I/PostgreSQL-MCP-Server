// 验证审查查询的参数绑定与筛选契约。
import test from "node:test";
import assert from "node:assert/strict";
import {getFunctionSourceQuery, getTablesByColumnsQuery, getActiveQueriesQuery, getDependenciesQuery} from "../src/audit-queries.js";

test("函数体搜索绑定字面包含词和排除词，不拼接 SQL", () => {
  const includes = ["fish_%", "' OR 1=1 --"];
  const excludes = ["taxon_id"];
  const result = getFunctionSourceQuery({schema: "pkg_admin", includes, excludes, fullSource: true, limit: 21});
  assert.deepEqual(result.params, ["pkg_admin", includes, excludes, true, 21]);
  assert.ok(!result.sql.includes(includes[1]));
  assert.match(result.sql, /strpos\(lower\(p\.prosrc\), lower\(term\)\) = 0/);
  assert.match(result.sql, /strpos\(lower\(p\.prosrc\), lower\(term\)\) > 0/);
});

test("字段筛选绑定必须存在和必须不存在的多个字段", () => {
  const result = getTablesByColumnsQuery({includes: ["fish_latin", "id"], excludes: ["taxon_id"], type: "foreign_table", limit: 21});
  assert.deepEqual(result.params, [null, ["fish_latin", "id"], ["taxon_id"], "foreign_table", 21]);
  assert.match(result.sql, /NOT EXISTS/);
  assert.match(result.sql, /NOT a\.attisdropped/);
});

test("活动查询限定当前库并排除自身连接", () => {
  const result = getActiveQueriesQuery({user: "reader", application: "api", minRunningSeconds: 60, query: "list_sys%", limit: 21});
  assert.deepEqual(result.params, ["reader", "api", 60, "list_sys%", 21]);
  assert.match(result.sql, /datname = current_database\(\)/);
  assert.match(result.sql, /pid <> pg_backend_pid\(\)/);
});

test("依赖查询绑定对象类型、函数重载及方向", () => {
  const input = {schema: "pkg_user", name: "login", type: "function", argumentTypes: "json", limit: 21};
  const reverse = getDependenciesQuery(input);
  const forward = getDependenciesQuery({...input, direction: "dependencies"});
  assert.deepEqual(reverse.params, ["pkg_user", "login", "function", "json", "dependents", 21]);
  assert.equal(forward.params[4], "dependencies");
  assert.match(reverse.sql, /e\.refclassid = t\.classid AND e\.refobjid = t\.objid/);
  assert.match(forward.sql, /e\.classid = t\.classid AND e\.objid = t\.objid/);
});
