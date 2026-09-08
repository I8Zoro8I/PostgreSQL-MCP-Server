import test from "node:test";
import assert from "node:assert/strict";
import {readCursorRows} from "../src/read-cursor.js";

test("游标只读取最大行数加一行用于截断判断", async () => {
  let requestedCount;
  const cursor = {
    read(count, callback) {
      requestedCount = count;
      callback(null, [{ id: 1 }, { id: 2 }, { id: 3 }]);
    }
  };

  const result = await readCursorRows(cursor, 2);

  assert.equal(requestedCount, 3);
  assert.deepEqual(result.rows, [{ id: 1 }, { id: 2 }]);
  assert.equal(result.truncated, true);
});
