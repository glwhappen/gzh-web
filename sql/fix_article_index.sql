-- ============================================
-- 微信公众号文章系统 - 数据库修复脚本
-- 问题：缺少 article_index 字段导致文章列表无法正确显示
-- ============================================

-- 1. 添加缺少的字段
ALTER TABLE articles ADD COLUMN IF NOT EXISTS article_index INTEGER;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS read_count INTEGER;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS like_count INTEGER;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS position VARCHAR(20);

-- 2. 创建 article_index 索引（可选，提升查询性能）
CREATE INDEX IF NOT EXISTS idx_articles_article_index ON articles(article_index);

-- 3. 创建重新计算 article_index 的函数
CREATE OR REPLACE FUNCTION recalculate_article_index(p_fakeid VARCHAR)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    WITH indexed AS (
        SELECT id,
               ROW_NUMBER() OVER (ORDER BY create_time ASC NULLS LAST) as new_index
        FROM articles
        WHERE fakeid = p_fakeid AND is_deleted = false
    )
    UPDATE articles a
    SET article_index = i.new_index
    FROM indexed i
    WHERE a.id = i.id;
END;
$$;

-- 4. 授权
GRANT EXECUTE ON FUNCTION recalculate_article_index TO anon;
GRANT EXECUTE ON FUNCTION recalculate_article_index TO service_role;

-- 5. 为所有公众号重新计算 article_index
DO $$
DECLARE
    fid RECORD;
BEGIN
    FOR fid IN SELECT DISTINCT fakeid FROM articles WHERE is_deleted = false LOOP
        PERFORM recalculate_article_index(fid.fakeid);
    END LOOP;
END $$;

-- 6. 验证结果
SELECT fakeid, COUNT(*) as article_count, MIN(article_index), MAX(article_index)
FROM articles
WHERE is_deleted = false
GROUP BY fakeid;
