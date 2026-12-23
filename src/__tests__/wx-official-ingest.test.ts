// @vitest-environment node

import { NextRequest } from 'next/server';
import { Pool } from 'pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/internal/wx-official-ingest/route';
import * as ingest from '@/lib/wx-official-ingest';

const token = 'test-only-ingest-token';
const article = {
  username: 'gh_article', nickname: '测试公众号', title: '测试文章', publishedAt: 1781347200,
  url: 'http://mp.weixin.qq.com/s?__biz=MTIzNA==&amp;mid=2247484000&amp;idx=1&amp;sn=abc123&amp;chksm=def456&amp;scene=1&amp;pass_ticket=drop#rd',
};
const secondItem = { ...article, url: article.url.replace('idx=1', 'idx=2'), title: '同批次次条文章' };
const secondAccount = {
  ...article, username: 'gh_other', nickname: '另一个公众号', url: article.url.replace('MTIzNA==', 'Njc4OQ=='),
};

function parseArticles(...articles: (typeof article)[]) {
  const parsed = ingest.parseWxOfficialPush({ articles });
  if (!parsed) throw new Error('Invalid test fixture');
  return parsed;
}

function request(body: string, authorization?: string, query = '') {
  return new NextRequest(`http://localhost/api/internal/wx-official-ingest${query}`, {
    method: 'POST', body, headers: { ...(authorization ? { authorization } : {}), 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('WeChat push validation', () => {
  it('canonicalizes a long URL without leaking tracking parameters or changing the account fakeid', () => {
    const [parsed] = parseArticles(article);
    expect(parsed.fakeid).toBe('MTIzNA==');
    expect(parsed.url).toBe('https://mp.weixin.qq.com/s?__biz=MTIzNA%3D%3D&mid=2247484000&idx=1&sn=abc123&chksm=def456');
    expect(parsed.appmsgid).toMatch(/^wx_[\w-]{43}$/);
    expect(ingest.normalizeWxArticleUrl('https://mp.weixin.qq.com/s?idx=01&mid=2247484000&sn=changed&__biz=MTIzNA')?.appmsgid)
      .toBe(parsed.appmsgid);
    expect(ingest.normalizeWxArticleUrl('https://mp.weixin.qq.com/s?__biz=+w==&mid=1&idx=1')?.fakeid).toBe('+w==');
  });

  it('distinguishes sub-articles and accounts even when the mid matches', () => {
    expect(new Set(parseArticles(article, secondItem, secondAccount).map(({ appmsgid }) => appmsgid)).size).toBe(3);
  });

  it.each([
    'https://mp.weixin.qq.com/s/short',
    'https://mp.weixin.qq.com/s?__biz=MTIzNA==&mid=1',
    'https://mp.weixin.qq.com/s?__biz=MTIzNB==&mid=1&idx=1',
    'https://mp.weixin.qq.com/s?__biz=MTIzNA==&mid=1&idx=0',
    'https://mp.weixin.qq.com/s?__biz=MTIzNA==&mid=1&idx=1&%69dx=2',
    'https://mp.weixin.qq.com/s?__biz=MTIzNA==&mid=1&idx=1&sn=a&sn=b',
    'https://mp.weixin.qq.com.evil.example/s?__biz=MTIzNA==&mid=1&idx=1',
    'https://evil.example/@mp.weixin.qq.com/s?__biz=MTIzNA==&mid=1&idx=1',
    'https://user@mp.weixin.qq.com/s?__biz=MTIzNA==&mid=1&idx=1',
    'https://mp.weixin.qq.com:443/s?__biz=MTIzNA==&mid=1&idx=1',
    'https://mp.weixin.qq.com/other/../s?__biz=MTIzNA==&mid=1&idx=1',
    'ftp://mp.weixin.qq.com/s?__biz=MTIzNA==&mid=1&idx=1',
  ])('rejects invalid or ambiguous URL %s', (url) => {
    expect(ingest.normalizeWxArticleUrl(url)).toBeNull();
  });

  it('validates all rows and accepts at most 50 entries', () => {
    expect(ingest.parseWxOfficialPush({ articles: Array(50).fill(article) })).toHaveLength(50);
    expect(ingest.parseWxOfficialPush({ articles: Array(51).fill(article) })).toBeNull();
    for (const patch of [
      { username: 'private-chat' }, { nickname: ' ' }, { title: 'x'.repeat(501) }, { title: 'nul\0byte' },
      { publishedAt: article.publishedAt * 1000 }, { publishedAt: 1.5 }, { publishedAt: '1781347200' },
      { digest: null }, { cover: 'javascript:alert(1)' },
    ]) {
      expect(ingest.parseWxOfficialPush({ articles: [article, { ...article, ...patch }] })).toBeNull();
    }
    expect(ingest.parseWxOfficialPush({ articles: [{ ...article, digest: '摘要', cover: 'https://mmbiz.qpic.cn/test' }] }))
      .toMatchObject([{ digest: '摘要', cover: 'https://mmbiz.qpic.cn/test' }]);
  });
});

describe('WeChat push HTTP handler', () => {
  it('requires the configured header token and rejects query-only and wrong tokens before reading JSON', async () => {
    const save = vi.spyOn(ingest, 'ingestWxOfficialArticles');
    vi.stubEnv('WX_OFFICIAL_INGEST_TOKEN', '');
    expect((await POST(request('{', `Bearer ${token}`))).status).toBe(401);
    vi.stubEnv('WX_OFFICIAL_INGEST_TOKEN', token);
    expect((await POST(request('{', undefined, `?token=${token}`))).status).toBe(401);
    expect((await POST(request('{', 'Bearer wrong'))).status).toBe(401);
    expect((await POST(request('{', `Basic ${token}`))).status).toBe(401);
    expect(save).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON and partially invalid batches without writing', async () => {
    vi.stubEnv('WX_OFFICIAL_INGEST_TOKEN', token);
    const save = vi.spyOn(ingest, 'ingestWxOfficialArticles');
    expect((await POST(request('{', `Bearer ${token}`))).status).toBe(400);
    expect((await POST(request(JSON.stringify({ articles: [article, { ...article, title: '' }] }), `Bearer ${token}`))).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it('returns per-input results and counts, including an in-batch replay', async () => {
    vi.stubEnv('WX_OFFICIAL_INGEST_TOKEN', token);
    const [head, tail] = parseArticles(article, secondItem);
    const results = [{ appmsgid: head.appmsgid, inserted: true }, { appmsgid: tail.appmsgid, inserted: false },
      { appmsgid: head.appmsgid, inserted: false }];
    const save = vi.spyOn(ingest, 'ingestWxOfficialArticles').mockResolvedValue(results);
    const response = await POST(request(JSON.stringify({ articles: [article, secondItem, article] }), `Bearer ${token}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, inserted: 1, existing: 2, articles: results });
    expect(save).toHaveBeenCalledWith([head, tail, head]);
  });

  it('does not expose raw database errors', async () => {
    vi.stubEnv('WX_OFFICIAL_INGEST_TOKEN', token);
    vi.spyOn(ingest, 'ingestWxOfficialArticles').mockRejectedValue(new Error(article.url));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await POST(request(JSON.stringify({ articles: [article] }), `Bearer ${token}`));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, error: 'Article ingest failed' });
    expect(log.mock.calls).toEqual([['wx-official-ingest: database transaction failed']]);
  });
});

const pgSocket = process.env.WX_OFFICIAL_INGEST_TEST_PG_SOCKET;

describe.skipIf(!pgSocket?.startsWith('/'))('WeChat push transactions on disposable PostgreSQL', () => {
  let database: Pool;

  function getDatabase() {
    database ??= new Pool({ host: pgSocket, port: 5432, user: 'postgres', database: 'wx_ingest_test', max: 4 });
    return database;
  }

  afterAll(async () => { await database?.end(); });

  it('reuses proven long-link identities but never guesses short-link equivalence', async () => {
    const db = getDatabase();
    const [head, tail, other] = parseArticles(article, secondItem, secondAccount);
    await db.query(`INSERT INTO public.official_accounts (fakeid, nickname, alias, last_synced_at)
      VALUES ($1, 'Existing nickname', 'Existing alias', '2026-01-02T00:00:00Z')`, [head.fakeid]);
    await db.query(`INSERT INTO public.articles (appmsgid, fakeid, title, link, content)
      VALUES ('2247484000', $1, $2, 'https://mp.weixin.qq.com/s/short', 'short content'),
             ('2247484001', $1, 'Legacy title', $3, 'legacy content')`, [head.fakeid, head.title, secondItem.url]);

    const saved = await ingest.persistWxOfficialArticles(db, [other, tail, head, head]);
    expect(saved).toEqual([
      { appmsgid: other.appmsgid, inserted: true }, { appmsgid: '2247484001', inserted: false },
      { appmsgid: head.appmsgid, inserted: true }, { appmsgid: head.appmsgid, inserted: false },
    ]);
    await expect(ingest.persistWxOfficialArticles(db, [{ ...head, publishedAt: head.publishedAt - 100, title: 'Changed in replay' }]))
      .resolves.toEqual([{ appmsgid: head.appmsgid, inserted: false }]);
    const account = await db.query(`SELECT nickname, alias, last_article_time, last_synced_at, synced_article_count
      FROM public.official_accounts WHERE fakeid = $1`, [head.fakeid]);
    expect(account.rows).toEqual([{
      nickname: 'Existing nickname', alias: 'Existing alias', last_article_time: new Date(head.publishedAt * 1000),
      last_synced_at: new Date('2026-01-02T00:00:00Z'), synced_article_count: null,
    }]);
    const rows = await db.query(`SELECT appmsgid, title, link, content FROM public.articles WHERE fakeid = $1 ORDER BY id`, [head.fakeid]);
    expect(rows.rows).toEqual([
      { appmsgid: '2247484000', title: head.title, link: 'https://mp.weixin.qq.com/s/short', content: 'short content' },
      { appmsgid: '2247484001', title: 'Legacy title', link: secondItem.url, content: 'legacy content' },
      { appmsgid: head.appmsgid, title: head.title, link: head.url, content: null },
    ]);
  });

  it('serializes reverse-ordered concurrent batches and preserves one row per identity', async () => {
    const db = getDatabase();
    const fresh = [article, secondItem, secondAccount].map((item) => ({ ...item, url: item.url.replace('2247484000', '22') }));
    const parsed = parseArticles(...fresh);
    const [first, second] = await Promise.all([
      ingest.persistWxOfficialArticles(db, parsed), ingest.persistWxOfficialArticles(db, [...parsed].reverse()),
    ]);
    expect(first.map(({ appmsgid }) => appmsgid)).toEqual(parsed.map(({ appmsgid }) => appmsgid));
    expect(second.map(({ appmsgid }) => appmsgid)).toEqual(parsed.map(({ appmsgid }) => appmsgid).reverse());
    expect([...first, ...second].filter(({ inserted }) => inserted)).toHaveLength(3);
  });

  it('rolls back previous inserts and timestamps if the deterministic ID has a conflicting row', async () => {
    const db = getDatabase();
    const [first, second] = parseArticles(
      { ...article, url: article.url.replace('MTIzNA==', 'MQ=='), publishedAt: article.publishedAt + 100 },
      { ...secondAccount, url: secondAccount.url.replace('Njc4OQ==', 'Mg==') },
    );
    await db.query(`INSERT INTO public.official_accounts (fakeid, nickname) VALUES ($1, 'Conflict fixture')`, [second.fakeid]);
    await db.query(`INSERT INTO public.articles (appmsgid, fakeid, link) VALUES ($1, $2, 'https://mp.weixin.qq.com/s/unrelated')`,
      [second.appmsgid, second.fakeid]);
    await expect(ingest.persistWxOfficialArticles(db, [first, second])).rejects.toThrow('Article identity conflict');
    expect((await db.query(`SELECT fakeid, last_article_time FROM public.official_accounts WHERE fakeid IN ($1, $2)`,
      [first.fakeid, second.fakeid])).rows).toEqual([{ fakeid: second.fakeid, last_article_time: null }]);
    expect((await db.query(`SELECT appmsgid FROM public.articles WHERE appmsgid IN ($1, $2)`,
      [first.appmsgid, second.appmsgid])).rows).toEqual([{ appmsgid: second.appmsgid }]);
  });

  it('makes new articles available to the existing content-worker lease function', async () => {
    const db = getDatabase();
    const [fresh] = parseArticles({ ...article, url: article.url.replace('2247484000', '23'), publishedAt: 1796000000 });
    await ingest.persistWxOfficialArticles(db, [fresh]);
    const claim = await db.query(`SELECT appmsgid, link, lease_token FROM claim_article_content_job($1, $2)`,
      ['ingest-test-worker', 'test-lease']);
    expect(claim.rows).toEqual([{ appmsgid: fresh.appmsgid, link: fresh.url, lease_token: 'test-lease' }]);
    const complete = await db.query(`UPDATE public.articles SET content = $3
      WHERE appmsgid = $1 AND content_fetch_lease_token = $2 RETURNING appmsgid`, [fresh.appmsgid, 'test-lease', '<p>正文</p>']);
    expect(complete.rows).toEqual([{ appmsgid: fresh.appmsgid }]);
  });
});
