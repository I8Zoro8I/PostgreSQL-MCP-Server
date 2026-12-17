export function resolveDatabase({database, project}, {databaseUrls, projectDatabases, projectName}) {
  const configured = Object.keys(databaseUrls);
  if (configured.length === 0) {
    throw new Error("必须设置 DATABASE_URL 或 DATABASE_URLS。");
  }
  const choices = `可用数据库：${configured.join(", ")}。`;
  const requireConfigured = (name) => {
    if (Object.hasOwn(databaseUrls, name)) return name;
    throw new Error(`未配置数据库 ${name}。${choices}`);
  };
  if (database?.trim()) return requireConfigured(database.trim());

  const currentProject = project?.trim() || projectName;
  if (currentProject) {
    const normalized = normalizeProjectName(currentProject);
    if (Object.hasOwn(projectDatabases, normalized)) {
      return requireConfigured(projectDatabases[normalized]);
    }
    const matches = configured.filter((name) => {
      const alias = normalizeProjectName(name);
      return normalized === alias || normalized.startsWith(`${alias}-`);
    });
    // 优先匹配最具体的项目库别名，如 gofishing-merchant 优先于 gofishing。
    const longest = Math.max(...matches.map((name) => normalizeProjectName(name).length));
    const best = matches.filter((name) => normalizeProjectName(name).length === longest);
    if (best.length === 1) return best[0];

    throw new Error(`无法根据项目 ${currentProject} 唯一确定数据库。请配置 MCP_PROJECT_DATABASES 或传入 database。${choices}`);
  }
  if (configured.length === 1) return configured[0];
  throw new Error(`请提供当前项目名 project 或明确指定 database。${choices}`);
}

export function normalizeProjectName(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_\p{Dash_Punctuation}]+/gu, "-");
}
