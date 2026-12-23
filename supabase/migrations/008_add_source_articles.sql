-- 添加 source_articles 字段，用于存储 AI 生成文章的源文章信息
ALTER TABLE articles 
ADD COLUMN IF NOT EXISTS source_articles JSONB;

COMMENT ON COLUMN articles.source_articles IS 'AI生成文章的源文章列表';
