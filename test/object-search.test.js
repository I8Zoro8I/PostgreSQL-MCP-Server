import test from "node:test";
import assert from "node:assert/strict";
import {getObjectSearchQuery} from "../src/object-search.js";

test("搜索把通配符与反斜杠当作字面量，并绑定筛选条件和上限", () => {
  const keyword = String.raw`Catch_%\记录`;
  const query = getObjectSearchQuery({keyword, schema: "fishing", type: "column", limit: 11});
  assert.deepEqual(query.params, [String.raw`%Catch\_\%\\记录%`, "fishing", "column", keyword, 11]);
  assert.ok(!query.sql.includes(keyword));

  assert.deepEqual(getObjectSearchQuery({keyword: "订单"}).params, ["%订单%", null, null, "订单", 20]);
});
