// 构建只读审查工具的参数化目录查询。
export function getFunctionSourceQuery({schema = null, includes, excludes = [], fullSource = false, limit}) {
  return {
    sql: `SELECT n.nspname AS schema_name, p.proname AS function_name,
        pg_get_function_identity_arguments(p.oid) AS identity_arguments,
        CASE WHEN $4::boolean THEN p.prosrc ELSE substring(p.prosrc FROM
          greatest(1, strpos(lower(p.prosrc), lower(($2::text[])[1])) - 120) FOR 500) END AS source,
        NOT $4::boolean AS source_excerpt
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE p.prokind IN ('f', 'w')
        AND left(n.nspname, 3) <> 'pg_' AND n.nspname <> 'information_schema'
        AND has_schema_privilege(n.oid, 'USAGE')
        AND ($1::text IS NULL OR n.nspname = $1)
        AND NOT EXISTS (SELECT 1 FROM unnest($2::text[]) term WHERE strpos(lower(p.prosrc), lower(term)) = 0)
        AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) term WHERE strpos(lower(p.prosrc), lower(term)) > 0)
      ORDER BY n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)
      LIMIT $5`,
    params: [schema, includes, excludes, fullSource, limit]
  };
}

export function getTablesByColumnsQuery({schema = null, includes, excludes = [], type = null, limit}) {
  return {
    sql: `SELECT n.nspname AS schema_name, c.relname AS table_name,
        CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned_table'
          WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' WHEN 'f' THEN 'foreign_table' END AS table_type
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND left(n.nspname, 3) <> 'pg_' AND n.nspname <> 'information_schema'
        AND has_schema_privilege(n.oid, 'USAGE') AND has_any_column_privilege(c.oid, 'SELECT')
        AND ($1::text IS NULL OR n.nspname = $1)
        AND NOT EXISTS (
          SELECT 1 FROM unnest($2::text[]) term WHERE NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_attribute a
            WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attname = term
              AND has_column_privilege(c.oid, a.attnum, 'SELECT')))
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attname = ANY($3::text[]))
        AND ($4::text IS NULL OR c.relkind::text = CASE $4
          WHEN 'table' THEN 'r' WHEN 'partitioned_table' THEN 'p' WHEN 'view' THEN 'v'
          WHEN 'materialized_view' THEN 'm' WHEN 'foreign_table' THEN 'f' END)
      ORDER BY n.nspname, c.relname LIMIT $5`,
    params: [schema, includes, excludes, type, limit]
  };
}

export function getActiveQueriesQuery({user = null, application = null, minRunningSeconds = 0, query = null, limit}) {
  return {
    sql: `SELECT pid, usename, application_name, state,
        extract(epoch FROM (clock_timestamp() - query_start)) AS running_seconds,
        wait_event_type, wait_event, query,
        '可见信息受当前连接账号权限限制' AS visibility_note
      FROM pg_catalog.pg_stat_activity
      WHERE datname = current_database() AND state = 'active' AND pid <> pg_backend_pid()
        AND ($1::text IS NULL OR usename = $1)
        AND ($2::text IS NULL OR application_name = $2)
        AND ($3::double precision = 0 OR query_start <= statement_timestamp() - make_interval(secs => $3::double precision))
        AND ($4::text IS NULL OR strpos(lower(query), lower($4)) > 0)
      ORDER BY query_start, pid LIMIT $5`,
    params: [user, application, minRunningSeconds, query, limit]
  };
}

export function getDependenciesQuery({schema, name, type, argumentTypes = null, direction = 'dependents', limit}) {
  return {
    sql: `WITH target AS (
        SELECT 'pg_catalog.pg_proc'::regclass::oid AS classid, p.oid AS objid
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE $3::text = 'function' AND n.nspname = $1 AND p.proname = $2
          AND p.prokind IN ('f', 'w') AND has_schema_privilege(n.oid, 'USAGE')
          AND p.oid = to_regprocedure(format('%I.%I(%s)', $1::text, $2::text, $4::text))
        UNION ALL
        SELECT 'pg_catalog.pg_class'::regclass::oid, c.oid
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE $3::text IN ('table', 'view') AND n.nspname = $1 AND c.relname = $2
          AND has_schema_privilege(n.oid, 'USAGE')
          AND (($3 = 'table' AND c.relkind IN ('r', 'p', 'f')) OR ($3 = 'view' AND c.relkind IN ('v', 'm')))
      ), edges AS (
        SELECT CASE WHEN r.oid IS NULL THEN d.classid ELSE 'pg_catalog.pg_class'::regclass::oid END AS classid,
          COALESCE(r.ev_class, d.objid) AS objid,
          CASE WHEN r.oid IS NULL THEN d.objsubid ELSE 0 END AS objsubid,
          d.refclassid, d.refobjid, d.refobjsubid, d.deptype
        FROM pg_catalog.pg_depend d
        LEFT JOIN pg_catalog.pg_rewrite r ON d.classid = 'pg_catalog.pg_rewrite'::regclass AND r.oid = d.objid
      )
      SELECT DISTINCT pg_describe_object(t.classid, t.objid, 0) AS target,
        pg_describe_object(e.classid, e.objid, e.objsubid) AS dependent_object,
        pg_describe_object(e.refclassid, e.refobjid, e.refobjsubid) AS referenced_object,
        e.deptype AS dependency_type, 'pg_depend' AS dependency_source,
        '仅包含目录记录的直接依赖；函数体及动态 SQL 可结合源码搜索补充候选引用' AS coverage_note
      FROM target t JOIN edges e ON
        ($5::text = 'dependents' AND e.refclassid = t.classid AND e.refobjid = t.objid)
        OR ($5::text = 'dependencies' AND e.classid = t.classid AND e.objid = t.objid)
      WHERE NOT (e.classid = e.refclassid AND e.objid = e.refobjid)
      ORDER BY target, dependent_object, referenced_object, dependency_type LIMIT $6`,
    params: [schema, name, type, argumentTypes, direction, limit]
  };
}
