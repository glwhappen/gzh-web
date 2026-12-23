-- 分布式文章内容抓取 worker 支持
-- 通过租约字段避免多个本地 worker 领取同一篇无正文文章。

ALTER TABLE articles
  ADD COLUMN IF NOT EXISTS content_fetching BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS content_fetch_started_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS content_fetch_lease_until TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS content_fetch_lease_token VARCHAR(100),
  ADD COLUMN IF NOT EXISTS content_fetch_worker_id VARCHAR(100),
  ADD COLUMN IF NOT EXISTS content_fetch_failed_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS content_fetch_error TEXT;

CREATE INDEX IF NOT EXISTS idx_articles_content_fetch_lease
  ON articles(content_fetch_lease_until)
  WHERE content IS NULL OR content = '';

CREATE OR REPLACE FUNCTION claim_article_content_job(
  p_worker_id TEXT,
  p_lease_token TEXT,
  p_lease_seconds INTEGER DEFAULT 900
)
RETURNS TABLE (
  appmsgid VARCHAR,
  fakeid VARCHAR,
  title VARCHAR,
  link TEXT,
  lease_token TEXT,
  lease_until TIMESTAMP WITH TIME ZONE
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_lease_until TIMESTAMP WITH TIME ZONE;
BEGIN
  v_lease_until := NOW() + make_interval(secs => GREATEST(60, LEAST(p_lease_seconds, 3600)));

  RETURN QUERY
  WITH candidate AS (
    SELECT a.appmsgid
    FROM articles a
    WHERE a.is_deleted = FALSE
      AND (a.content IS NULL OR a.content = '')
      AND a.link IS NOT NULL
      AND a.link ILIKE '%mp.weixin.qq.com%'
      AND (
        a.content_fetch_lease_until IS NULL
        OR a.content_fetch_lease_until < NOW()
      )
    ORDER BY a.create_time DESC NULLS LAST, a.id DESC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  ), updated AS (
    UPDATE articles a
    SET
      content_fetching = TRUE,
      content_fetch_started_at = NOW(),
      content_fetch_lease_until = v_lease_until,
      content_fetch_lease_token = p_lease_token,
      content_fetch_worker_id = LEFT(COALESCE(p_worker_id, 'anonymous-worker'), 100),
      content_fetch_error = NULL
    FROM candidate c
    WHERE a.appmsgid = c.appmsgid
    RETURNING a.appmsgid, a.fakeid, a.title, a.link, a.content_fetch_lease_token, a.content_fetch_lease_until
  )
  SELECT
    u.appmsgid,
    u.fakeid,
    u.title,
    u.link,
    u.content_fetch_lease_token::TEXT AS lease_token,
    u.content_fetch_lease_until AS lease_until
  FROM updated u;
END;
$$;

GRANT EXECUTE ON FUNCTION claim_article_content_job(TEXT, TEXT, INTEGER) TO anon;
GRANT EXECUTE ON FUNCTION claim_article_content_job(TEXT, TEXT, INTEGER) TO service_role;
