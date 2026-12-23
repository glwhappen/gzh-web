import { createHash, timingSafeEqual } from 'node:crypto';
import { Pool } from 'pg';

const articleParams = ['__biz', 'mid', 'idx', 'sn', 'chksm'] as const;

type ArticleLink = { url: string; fakeid: string; appmsgid: string };
type PushArticle = ArticleLink & {
  username: string;
  nickname: string;
  title: string;
  publishedAt: number;
  digest?: string;
  cover?: string;
};
type SavedArticle = { appmsgid: string; inserted: boolean };

function sha256(value: string) {
  return createHash('sha256').update(value).digest();
}

export function isWxOfficialIngestAuthorized(authorization: string | null, expected: string | undefined) {
  const token = authorization?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  return Boolean(expected && token && timingSafeEqual(sha256(token), sha256(expected)));
}

function normalizeBiz(value: string) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const canonical = Buffer.from(value, 'base64').toString('base64');
  if (!canonical || canonical.length > 100) return null;
  return value === canonical || value === canonical.replace(/=+$/, '') ? canonical : null;
}

function normalizePositiveInteger(value: string) {
  if (!/^\d{1,20}$/.test(value)) return null;
  return value.replace(/^0+/, '') || null;
}

export function normalizeWxArticleUrl(value: string): ArticleLink | null {
  if (!isText(value, 4096) || /[\s\\]/.test(value)) return null;
  if (!/^https?:\/\/mp\.weixin\.qq\.com\/s\?/i.test(value)) return null;

  const url = new URL(value.replace(/&amp;/gi, '&'));
  if (url.origin !== `${url.protocol}//mp.weixin.qq.com` || url.pathname !== '/s') return null;
  const params = new URLSearchParams(url.search.replace(/\+/g, '%2B'));
  if (articleParams.some((name) => params.getAll(name).length > 1)) return null;

  const fakeid = normalizeBiz(params.get('__biz') ?? '');
  const mid = normalizePositiveInteger(params.get('mid') ?? '');
  const idx = normalizePositiveInteger(params.get('idx') ?? '');
  if (!fakeid || !mid || !idx) return null;

  const canonical = new URL('https://mp.weixin.qq.com/s');
  canonical.search = new URLSearchParams({ __biz: fakeid, mid, idx }).toString();
  for (const name of ['sn', 'chksm']) {
    const param = params.get(name);
    if (!param) continue;
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(param)) return null;
    canonical.searchParams.set(name, param);
  }

  return {
    url: canonical.href,
    fakeid,
    appmsgid: `wx_${sha256(`${fakeid}:${mid}:${idx}`).toString('base64url')}`,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength * 2 &&
    [...value].length <= maxLength && !value.includes('\0') &&
    Buffer.from(value).toString() === value;
}

function isCover(value: unknown): value is string {
  if (!isText(value, 4096)) return false;
  if (value === '') return true;
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

export function parseWxOfficialPush(body: unknown): PushArticle[] | null {
  if (!isRecord(body) || !Array.isArray(body.articles) || body.articles.length > 50) return null;

  const articles: PushArticle[] = [];
  for (const value of body.articles) {
    if (!isRecord(value)) return null;
    const { username, nickname, title, url, publishedAt, digest, cover } = value;
    if (typeof username !== 'string' || !/^gh_[A-Za-z0-9_]{1,97}$/.test(username) ||
        !isText(nickname, 200) || !nickname.trim() || !isText(title, 500) || !title.trim() ||
        typeof url !== 'string' || typeof publishedAt !== 'number' ||
        !Number.isInteger(publishedAt) || publishedAt < 0 || publishedAt > 253402300799 ||
        (digest !== undefined && !isText(digest, 5000)) || (cover !== undefined && !isCover(cover))) {
      return null;
    }
    const link = normalizeWxArticleUrl(url);
    if (!link) return null;
    articles.push({ ...link, username, nickname: nickname.trim(), title: title.trim(), publishedAt, digest, cover });
  }
  return articles;
}

let pool: Pool | undefined;

export async function ingestWxOfficialArticles(articles: PushArticle[]): Promise<SavedArticle[]> {
  if (articles.length === 0) return [];
  if (!process.env.DATABASE_URL) throw new Error('Missing database configuration');
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 });
    pool.on('error', () => console.error('wx-official-ingest: idle database connection failed'));
  }
  return persistWxOfficialArticles(pool, articles);
}

export async function persistWxOfficialArticles(database: Pool, articles: PushArticle[]): Promise<SavedArticle[]> {
  const groups = new Map<string, { article: PushArticle; index: number }[]>();
  for (const [index, article] of articles.entries()) {
    const group = groups.get(article.fakeid) ?? [];
    group.push({ article, index });
    groups.set(article.fakeid, group);
  }

  const results: SavedArticle[] = [];
  const client = await database.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    for (const fakeid of [...groups.keys()].sort()) {
      const group = groups.get(fakeid)!;
      const newest = group.reduce((latest, { article }) => article.publishedAt > latest.publishedAt ? article : latest,
        group[0].article);
      await client.query(`
        INSERT INTO public.official_accounts AS account (fakeid, nickname, alias, last_article_time)
        VALUES ($1, $2, $3, to_timestamp($4))
        ON CONFLICT (fakeid) DO UPDATE
        SET last_article_time = GREATEST(account.last_article_time, EXCLUDED.last_article_time)
        WHERE account.last_article_time IS NULL OR account.last_article_time < EXCLUDED.last_article_time
      `, [fakeid, newest.nickname, newest.username, newest.publishedAt]);

      const stored = await client.query<{ appmsgid: string; link: string }>(`
        SELECT appmsgid, link FROM public.articles
        WHERE fakeid = $1 AND link IS NOT NULL
        ORDER BY id
      `, [fakeid]);
      const identities = new Map<string, string>();
      for (const row of stored.rows) {
        const link = normalizeWxArticleUrl(row.link);
        if (link?.fakeid === fakeid && (row.appmsgid === link.appmsgid || !identities.has(link.appmsgid))) {
          identities.set(link.appmsgid, row.appmsgid);
        }
      }

      for (const { article, index } of group) {
        const existingId = identities.get(article.appmsgid);
        if (existingId !== undefined) {
          results[index] = { appmsgid: existingId, inserted: false };
          continue;
        }
        const inserted = await client.query(`
          INSERT INTO public.articles (appmsgid, fakeid, title, link, create_time, digest, cover, publish_type)
          VALUES ($1, $2, $3, $4, to_timestamp($5), $6, $7, 1)
          ON CONFLICT (appmsgid) DO NOTHING
          RETURNING appmsgid
        `, [article.appmsgid, fakeid, article.title, article.url, article.publishedAt, article.digest, article.cover]);
        if (inserted.rowCount !== 1) throw new Error('Article identity conflict');
        identities.set(article.appmsgid, article.appmsgid);
        results[index] = { appmsgid: article.appmsgid, inserted: true };
      }
    }
    await client.query('COMMIT');
    return results;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}
