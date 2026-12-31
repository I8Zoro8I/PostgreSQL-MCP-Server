// 查询函数完整定义，并支持按参数类型定位重载。
export const FUNCTION_DEFINITION_SQL = `
  SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS identity_arguments,
    pg_get_function_result(p.oid) AS result_type,
    pg_get_functiondef(p.oid) AS definition
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = $1
    AND p.proname = $2
    AND p.prokind IN ('f', 'w')
    AND ($3::text IS NULL OR p.oid = to_regprocedure(format('%I.%I(%s)', $1::text, $2::text, $3::text)))
  ORDER BY pg_get_function_identity_arguments(p.oid)
`;

export function getFunctionDefinitionQuery(schema, functionName, argumentTypes = null) {
  return {
    sql: FUNCTION_DEFINITION_SQL,
    params: [schema, functionName, argumentTypes]
  };
}
