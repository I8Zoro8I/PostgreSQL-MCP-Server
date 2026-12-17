export const objectTypes = ["schema", "table", "view", "materialized_view", "column", "function"];

const OBJECT_SEARCH_SQL = `
  WITH namespaces AS (
    SELECT n.oid, n.nspname
    FROM pg_catalog.pg_namespace n
    WHERE left(n.nspname, 3) <> 'pg_' AND n.nspname <> 'information_schema'
      AND ($2::text IS NULL OR n.nspname = $2)
      AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
  ), objects AS (
    SELECT
      'schema'::text AS object_type,
      n.nspname AS schema_name,
      n.nspname AS object_name,
      NULL::name AS column_name,
      NULL::text AS details,
      obj_description(n.oid, 'pg_namespace') AS comment
    FROM namespaces n

    UNION ALL

    SELECT
      CASE c.relkind
        WHEN 'm' THEN 'materialized_view'
        WHEN 'v' THEN 'view'
        ELSE 'table'
      END,
      n.nspname,
      c.relname,
      NULL::name,
      NULL::text,
      obj_description(c.oid, 'pg_class')
    FROM pg_catalog.pg_class c
    JOIN namespaces n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND pg_catalog.has_any_column_privilege(c.oid, 'SELECT')

    UNION ALL

    SELECT
      'column',
      n.nspname,
      c.relname,
      a.attname,
      pg_catalog.format_type(a.atttypid, a.atttypmod),
      col_description(c.oid, a.attnum)
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN namespaces n ON n.oid = c.relnamespace
    WHERE a.attnum > 0 AND NOT a.attisdropped
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND pg_catalog.has_column_privilege(c.oid, a.attnum, 'SELECT')

    UNION ALL

    SELECT
      'function',
      n.nspname,
      p.proname,
      NULL::name,
      pg_get_function_identity_arguments(p.oid) || ' -> ' || pg_get_function_result(p.oid),
      obj_description(p.oid, 'pg_proc')
    FROM pg_catalog.pg_proc p
    JOIN namespaces n ON n.oid = p.pronamespace
    WHERE p.prokind IN ('f', 'w') AND pg_catalog.has_function_privilege(p.oid, 'EXECUTE')
  )
  SELECT object_type, schema_name, object_name, column_name, details, comment
  FROM objects
  WHERE (
      COALESCE(column_name, object_name) ILIKE $1 ESCAPE E'\\\\'
      OR COALESCE(comment, '') ILIKE $1 ESCAPE E'\\\\'
    )
    AND ($3::text IS NULL OR object_type = $3)
  ORDER BY
    CASE WHEN lower(COALESCE(column_name, object_name)) = lower($4) THEN 0 ELSE 1 END,
    object_type, schema_name, object_name, column_name, details
  LIMIT $5
`;

export function getObjectSearchQuery({keyword, schema = null, type = null, limit = 20}) {
  const literalPattern = `%${String(keyword).replace(/[\\%_]/g, "\\$&")}%`;
  return {
    sql: OBJECT_SEARCH_SQL,
    params: [literalPattern, schema, type, keyword, limit]
  };
}

export {OBJECT_SEARCH_SQL};
