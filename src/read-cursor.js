export function readCursorRows(cursor, maxRows) {
  return new Promise((resolve, reject) => {
    cursor.read(maxRows + 1, (error, rows) => {
      if (error) {
        reject(error);
        return;
      }

      resolve({
        rows: rows.slice(0, maxRows),
        truncated: rows.length > maxRows
      });
    });
  });
}

export function closeCursor(cursor) {
  return new Promise((resolve, reject) => {
    cursor.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
