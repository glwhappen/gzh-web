import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { ARTICLE_CONTENT_RETRY_AFTER_MS, WX_PUSH_APPMSGID_PATTERN } from './wechat-public-fetch';

interface ClaimedArticle {
  appmsgid: string;
  link: string;
  lease: string;
  push: boolean;
}

let pool: Pool | undefined;

function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('Missing database configuration');
    pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5000, allowExitOnIdle: true });
    pool.on('error', () => console.error('[ArticleContent] 空闲数据库连接失败'));
  }
  return pool;
}

export async function claimArticleContent(push: boolean): Promise<ClaimedArticle | null> {
  const lease = randomUUID();
  const { rows: [article] } = await getPool().query<Pick<ClaimedArticle, 'appmsgid' | 'link'>>(`
    WITH candidate AS (
      SELECT a.id
      FROM public.articles AS a
      WHERE NOT a.is_deleted
        AND a.link IS NOT NULL
        AND (a.content IS NULL OR a.content = '')
        AND (a.content_fetch_lease_until IS NULL OR a.content_fetch_lease_until <= NOW())
        AND (a.content_fetch_failed_at IS NULL OR a.content_fetch_failed_at <= NOW() - make_interval(secs => $4::double precision))
        AND ((a.appmsgid COLLATE "C") ~ $1::text) = $2::boolean
      ORDER BY a.content_fetch_failed_at ASC NULLS FIRST, a.create_time DESC NULLS LAST, a.appmsgid
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE public.articles AS a
    SET content_fetching = TRUE,
        content_fetch_started_at = NOW(),
        content_fetch_lease_until = NOW() + INTERVAL '2 minutes',
        content_fetch_lease_token = $3,
        content_fetch_worker_id = 'article-content-cron'
    FROM candidate
    WHERE a.id = candidate.id
    RETURNING a.appmsgid, a.link
  `, [WX_PUSH_APPMSGID_PATTERN.source, push, lease, ARTICLE_CONTENT_RETRY_AFTER_MS / 1000]);
  return article ? { ...article, lease, push } : null;
}

export async function completeArticleContent(article: ClaimedArticle, content: string | null, errorMessage: string | null): Promise<boolean> {
  const { rowCount } = await getPool().query(`
    UPDATE public.articles AS a
    SET content = COALESCE($4::text, a.content),
        content_fetched_at = CASE WHEN $4::text IS NOT NULL THEN NOW() ELSE a.content_fetched_at END,
        content_fetch_failed_at = CASE WHEN $4::text IS NULL THEN NOW() END,
        content_fetch_error = $5,
        content_fetching = FALSE,
        content_fetch_started_at = NULL,
        content_fetch_lease_until = NULL,
        content_fetch_lease_token = NULL,
        content_fetch_worker_id = NULL
    WHERE a.appmsgid = $1 AND a.content_fetch_lease_token = $2 AND a.link = $3
      AND a.content_fetch_lease_until > NOW() AND NOT a.is_deleted
      AND (a.content IS NULL OR a.content = '')
  `, [article.appmsgid, article.lease, article.link, content, errorMessage]);
  return rowCount === 1;
}
