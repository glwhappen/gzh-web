// @vitest-environment node
import { NextRequest } from 'next/server';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as imageProxy } from '@/app/api/image-proxy/route';
import { POST as cron } from '@/app/api/cron/fetch-latest-no-content/route';
import { GET as readArticle } from '@/app/api/articles/[appmsgid]/route';
import { POST as refetchArticle } from '@/app/api/articles/[appmsgid]/refetch/route';
import { POST as batchFetch } from '@/app/api/articles/batch-fetch-content/route';
import { fetchPublicWechatArticle } from '@/app/api/articles/[appmsgid]/fetch-content';
import { isWxPushArticleId } from '@/lib/wechat-public-fetch';
import { claimArticleContent, completeArticleContent } from '@/lib/article-content-cron-db';

const mocks = vi.hoisted(() => ({ database: vi.fn<typeof fetch>(), breaker: vi.fn<() => Promise<boolean>>() }));
vi.mock('@/storage/database/supabase-client', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return { supabase: createClient('http://localhost:54321', 'local-test-key', { global: { fetch: mocks.database } }) };
});
vi.mock('@/lib/wechat-circuit-breaker', () => ({ shouldSkipWechatWork: mocks.breaker }));
vi.mock('@/lib/auth', () => ({ getAuthUser: () => null }));

const upstream = vi.fn<typeof fetch>();
const push = { appmsgid: `wx_${'A'.repeat(43)}`, link: 'https://mp.weixin.qq.com/s?__biz=sample&mid=1&idx=1&sn=sample' };
const nextPush = { appmsgid: `wx_${'B'.repeat(42)}_`, link: 'https://mp.weixin.qq.com/s/next' };
const html = '<div id="js_content"><section style="color: #333"><p>模拟的微信正文</p><img data-src="http://mmbiz.qpic.cn/sample/0">'
  + '<script type="application/json">{"example": true}</script><iframe title="备用内容"></iframe></section></div>';
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const cronTestDatabaseUrl = process.env.ARTICLE_CONTENT_CRON_TEST_DATABASE_URL;

function htmlResponse(body = html) {
  return new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function cronRequest(token?: string) {
  return new Request('http://localhost/api/cron/fetch-latest-no-content', {
    method: 'POST', headers: token ? { 'x-gzh-cron-token': token } : {},
  });
}

function imageRequest(url: string) {
  return new NextRequest(`http://localhost/api/image-proxy?url=${encodeURIComponent(url)}`);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('GZH_CRON_TOKEN', 'cron-test-key');
  vi.stubEnv('WX_OFFICIAL_INGEST_TOKEN', 'ingest-test-key');
  vi.stubEnv('GZH_LEGACY_ARTICLE_CONTENT_ENABLED', 'false');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('public article body', () => {
  it('follows a normal same-host /s redirect and keeps readable safe markup and images', async () => {
    upstream.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: '/s/sample' } }));
    upstream.mockResolvedValueOnce(htmlResponse());
    const result = await fetchPublicWechatArticle(push.link);
    expect(result.content).toContain('<p>模拟的微信正文</p>');
    expect(result.content).toContain('style="color: #333"');
    expect(result.content).toContain('/api/image-proxy?url=http%3A%2F%2Fmmbiz.qpic.cn%2Fsample%2F0');
    expect(result.content).not.toMatch(/<script|<iframe/);
    expect(String(upstream.mock.calls[1][0])).toBe('https://mp.weixin.qq.com/s/sample');
    expect(upstream.mock.calls[1][1]?.signal).toBe(upstream.mock.calls[0][1]?.signal);
    expect(upstream.mock.calls[1][1]?.redirect).toBe('manual');
  });

  it('stops on a verification response and does not retry', async () => {
    upstream.mockResolvedValueOnce(htmlResponse('<div class="weui-msg__title">请完成安全验证</div>'));
    await expect(fetchPublicWechatArticle(push.link)).rejects.toThrow('上游要求安全验证');
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('rejects a streamed response beyond the content budget', async () => {
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(3 * 1024 * 1024));
      controller.enqueue(new Uint8Array(2 * 1024 * 1024));
      controller.close();
    } });
    upstream.mockResolvedValueOnce(new Response(stream, { headers: { 'Content-Type': 'text/html' } }));
    await expect(fetchPublicWechatArticle(push.link)).rejects.toThrow('体积限制');
  });
});

describe('article content queue', () => {
  it('classifies only complete push IDs, not legacy numbers or temporary prefixes', () => {
    expect(isWxPushArticleId(push.appmsgid)).toBe(true);
    expect(isWxPushArticleId(nextPush.appmsgid)).toBe(true);
    expect(isWxPushArticleId('2108765432')).toBe(false);
    expect(isWxPushArticleId('wxp_sample')).toBe(false);
    expect(isWxPushArticleId('wx_short')).toBe(false);
  });

  it('fails closed for missing, mismatched and disabled cron credentials', async () => {
    expect((await cron(cronRequest())).status).toBe(401);
    expect((await cron(cronRequest('ingest-test-key'))).status).toBe(401);
    vi.stubEnv('GZH_CRON_TOKEN', '');
    expect((await cron(cronRequest('cron-test-key'))).status).toBe(401);
    expect(mocks.database).not.toHaveBeenCalled();
  });

  it('returns idle and consults the breaker only for enabled legacy work', async () => {
    vi.stubEnv('WX_OFFICIAL_INGEST_TOKEN', '');
    expect(await (await cron(cronRequest('cron-test-key'))).json()).toMatchObject({ result: { status: 'idle' } });
    vi.stubEnv('GZH_LEGACY_ARTICLE_CONTENT_ENABLED', 'true');
    mocks.breaker.mockResolvedValueOnce(true);
    expect(await (await cron(cronRequest('cron-test-key'))).json()).toMatchObject({ result: { status: 'idle' } });
    expect(mocks.breaker).toHaveBeenCalledWith('ArticleContent');
    expect(mocks.database).not.toHaveBeenCalled();
  });

  it('exposes a generic retry state in GET and does not make an upstream request', async () => {
    mocks.database.mockResolvedValueOnce(Response.json({
      ...push, fakeid: 'sample', content: null, content_fetch_failed_at: new Date().toISOString(),
      content_fetch_lease_until: null,
    })).mockResolvedValueOnce(Response.json({ nickname: '例子' }));
    const result = await readArticle(new NextRequest('http://localhost/article?withContent=true'), {
      params: Promise.resolve({ appmsgid: push.appmsgid }),
    });
    expect(await result.json()).toMatchObject({ contentFetchStatus: 'retry_wait', fetchFailed: true, isFetching: false });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('leaves pushed articles to the queue on refetch and batch fetch', async () => {
    mocks.database.mockResolvedValueOnce(Response.json(push)).mockResolvedValueOnce(Response.json(push));
    const request = new NextRequest('http://localhost/article/refetch', { method: 'POST' });
    expect((await refetchArticle(request, { params: Promise.resolve({ appmsgid: push.appmsgid }) })).status).toBe(409);
    const batch = await batchFetch(new NextRequest('http://localhost/articles/batch', {
      method: 'POST', body: JSON.stringify({ appmsgids: [push.appmsgid] }),
    }));
    expect(await batch.json()).toMatchObject({ results: { skipped: 1, failed: 0, success: 0 } });
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe.skipIf(!cronTestDatabaseUrl)('article content queue with PostgreSQL', () => {
  const fakeid = 'cron-integration-fixture';
  let database: Pool;

  beforeAll(async () => {
    const url = new URL(cronTestDatabaseUrl!);
    if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.pathname !== '/gzh_cron_test' || url.search || url.hash) {
      throw new Error('Expected a dedicated local gzh_cron_test database');
    }
    database = new Pool({ connectionString: url.href, connectionTimeoutMillis: 5000 });
    await database.query('INSERT INTO public.official_accounts (fakeid, nickname) VALUES ($1, $1) ON CONFLICT DO NOTHING', [fakeid]);
  });

  beforeEach(async () => {
    vi.stubEnv('DATABASE_URL', cronTestDatabaseUrl);
    await database.query('DELETE FROM public.articles WHERE fakeid = $1', [fakeid]);
    await database.query(`
      INSERT INTO public.articles (appmsgid, fakeid, link, create_time, content)
      VALUES ($1, $5, $2, NOW(), NULL), ($3, $5, $4, NOW() - INTERVAL '1 minute', '')
    `, [push.appmsgid, push.link, nextPush.appmsgid, nextPush.link, fakeid]);
  });

  afterAll(async () => {
    if (database) await database.end();
  });

  it('completes through the authenticated route and persists backoff before selecting the next eligible article', async () => {
    vi.stubEnv('GZH_LEGACY_ARTICLE_CONTENT_ENABLED', 'true');
    mocks.breaker.mockResolvedValue(true);
    upstream.mockResolvedValueOnce(htmlResponse('<h1>暂无正文</h1>')).mockResolvedValueOnce(htmlResponse());

    const failed = await cron(cronRequest('cron-test-key'));
    expect(failed.status).toBe(200);
    expect(await failed.json()).toMatchObject({ success: true, result: { status: 'failed', appmsgid: push.appmsgid } });
    const fetched = await cron(cronRequest('cron-test-key'));
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toMatchObject({ success: true, result: { status: 'fetched', appmsgid: nextPush.appmsgid } });
    expect(mocks.breaker).not.toHaveBeenCalled();
    expect(mocks.database).not.toHaveBeenCalled();

    const { rows } = await database.query(`
      SELECT content, content_fetched_at, content_fetch_failed_at, content_fetch_error, content_fetch_lease_token, content_fetching
      FROM public.articles WHERE fakeid = $1 ORDER BY appmsgid
    `, [fakeid]);
    expect(rows).toMatchObject([
      { content: null, content_fetched_at: null, content_fetch_failed_at: expect.any(Date),
        content_fetch_error: '未找到可用正文', content_fetch_lease_token: null, content_fetching: false },
      { content: expect.stringContaining('模拟的微信正文'), content_fetched_at: expect.any(Date),
        content_fetch_failed_at: null, content_fetch_error: null, content_fetch_lease_token: null, content_fetching: false },
    ]);
    expect(await (await cron(cronRequest('cron-test-key'))).json()).toMatchObject({ result: { status: 'idle' } });
    expect(mocks.breaker).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledTimes(2);

    await database.query("UPDATE public.articles SET content_fetch_failed_at = NOW() - INTERVAL '31 minutes' WHERE appmsgid = $1", [push.appmsgid]);
    expect(await claimArticleContent(true)).toMatchObject({ appmsgid: push.appmsgid });
  });

  it('skips a locked candidate and gives concurrent claims distinct articles', async () => {
    const blocker = await database.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM public.articles WHERE appmsgid = $1 FOR UPDATE', [push.appmsgid]);
      expect(await claimArticleContent(true)).toMatchObject({ appmsgid: nextPush.appmsgid });
      expect(await claimArticleContent(true)).toBeNull();
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
    const contenders = await Promise.all([claimArticleContent(true), claimArticleContent(true)]);
    expect(contenders.filter(Boolean)).toMatchObject([{ appmsgid: push.appmsgid }]);

    await database.query('UPDATE public.articles SET content_fetch_lease_until = NULL WHERE fakeid = $1', [fakeid]);
    const paired = await Promise.all([claimArticleContent(true), claimArticleContent(true)]);
    expect(new Set(paired.map(article => article?.appmsgid))).toEqual(new Set([push.appmsgid, nextPush.appmsgid]));
  });

  it('prevents expired, replaced and superseded leases from overwriting content', async () => {
    const claim = await claimArticleContent(true);
    expect(claim).toMatchObject({ appmsgid: push.appmsgid });
    expect(await claimArticleContent(false)).toBeNull();
    await database.query('INSERT INTO public.articles (appmsgid, fakeid, link) VALUES ($1, $2, $3)', ['12345', fakeid, nextPush.link]);
    expect(await claimArticleContent(false)).toMatchObject({ appmsgid: '12345', push: false });
    await database.query("UPDATE public.articles SET content_fetch_lease_until = NOW() - INTERVAL '1 second' WHERE appmsgid = $1", [push.appmsgid]);
    expect(await completeArticleContent(claim!, '<p>expired</p>', null)).toBe(false);

    const replacement = await claimArticleContent(true);
    expect(replacement).toMatchObject({ appmsgid: push.appmsgid });
    expect(replacement?.lease).not.toBe(claim?.lease);
    expect(await completeArticleContent(claim!, '<p>stale</p>', null)).toBe(false);

    await database.query('UPDATE public.articles SET content = $2 WHERE appmsgid = $1', [push.appmsgid, '<p>peer</p>']);
    expect(await completeArticleContent(replacement!, '<p>discarded</p>', null)).toBe(false);
    const { rows } = await database.query('SELECT content FROM public.articles WHERE appmsgid = $1', [push.appmsgid]);
    expect(rows).toEqual([{ content: '<p>peer</p>' }]);
  });
});

describe('image proxy', () => {
  it('preserves allowlisted HTTP and accepts PNG after an ordinary same-host redirect', async () => {
    upstream.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: '/sample/0' } }));
    upstream.mockResolvedValueOnce(new Response(png, { headers: { 'Content-Type': 'image/png' } }));
    const result = await imageProxy(imageRequest('http://mmbiz.qpic.cn/sample'));
    expect(result.status).toBe(200);
    expect(result.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(png);
    expect(String(upstream.mock.calls[1][0])).toBe('http://mmbiz.qpic.cn/sample/0');
    expect(new Headers(upstream.mock.calls[0][1]?.headers).has('x-gzh-cron-token')).toBe(false);
  });

  it('rejects an unsupported image type, a non-image body and an oversized response', async () => {
    upstream.mockResolvedValueOnce(new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }))
      .mockResolvedValueOnce(new Response('not an image', { headers: { 'Content-Type': 'image/png' } }))
      .mockResolvedValueOnce(new Response(png, { headers: { 'Content-Type': 'image/png', 'Content-Length': '9000000' } }));
    for (let attempt = 0; attempt < 3; attempt++) {
      expect((await imageProxy(imageRequest('https://mmbiz.qpic.cn/sample'))).status).toBe(502);
    }
  });

  it('returns a gateway timeout on a mocked upstream timeout', async () => {
    upstream.mockRejectedValueOnce(new DOMException('The operation timed out', 'TimeoutError'));
    expect((await imageProxy(imageRequest('https://mmbiz.qpic.cn/sample'))).status).toBe(504);
  });

  it('does not follow redirects to another supported CDN hostname', async () => {
    upstream.mockResolvedValueOnce(new Response(null, {
      status: 302, headers: { Location: 'https://wx.qlogo.cn/sample/0' },
    }));
    expect((await imageProxy(imageRequest('https://mmbiz.qpic.cn/sample'))).status).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
