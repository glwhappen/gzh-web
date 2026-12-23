-- 创建加权搜索公众号的函数
-- 搜索标题、别名和描述，并按权重排序
CREATE OR REPLACE FUNCTION search_official_accounts_weighted(
  search_keyword TEXT,
  limit_count INTEGER DEFAULT 20
)
RETURNS SETOF official_accounts
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT oa.*
  FROM official_accounts oa
  LEFT JOIN accounts a ON oa.account_id = a.id
  WHERE 
    oa.nickname ILIKE '%' || search_keyword || '%'
    OR oa.alias ILIKE '%' || search_keyword || '%'
    OR oa.signature ILIKE '%' || search_keyword || '%'
  ORDER BY
    -- 权重排序：标题匹配 > 别名匹配 > 描述匹配
    CASE
      WHEN oa.nickname ILIKE '%' || search_keyword || '%' THEN 3
      WHEN oa.alias ILIKE '%' || search_keyword || '%' THEN 2
      WHEN oa.signature ILIKE '%' || search_keyword || '%' THEN 1
      ELSE 0
    END DESC,
    -- 如果权重相同，按文章数排序
    oa.article_count DESC NULLS LAST,
    -- 最后按更新时间排序
    oa.last_synced_at DESC NULLS LAST
  LIMIT limit_count;
END;
$$;

-- 添加注释
COMMENT ON FUNCTION search_official_accounts_weighted(TEXT, INTEGER) IS 
'搜索公众号，支持标题、别名和描述搜索，并按权重排序（标题权重最高）';
