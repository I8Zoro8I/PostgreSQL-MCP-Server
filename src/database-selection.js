export function requireDatabase(database) {
  if (typeof database !== "string" || database.trim() === "") {
    throw new Error("请先告知目标数据库，并在 database 参数中明确指定已配置的数据库名称。");
  }
  return database;
}
