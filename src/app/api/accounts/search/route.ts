import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { Pool } from 'pg';

// 请求频率控制
const CACHE_DURATION = 24 * 60 * 60 * 1000; // 24小时
const PAGE_SIZE = 20; // 每页数量
const MAX_SEARCH_RESULTS = 1000;

// 大家拉 AccessToken
const DAJIALA_ACCESS_TOKEN = process.env.DAJIALA_ACCESS_TOKEN || process.env.DAJIALA_TOKEN || '';
let fuzzySearchFunctionReady = false;

async function ensureFuzzySearchFunctionExists() {
  if (fuzzySearchFunctionReady) return;

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    const db = await pool.connect();

    await db.query(`
      DO $$
      BEGIN
        CREATE EXTENSION IF NOT EXISTS pg_trgm;
      EXCEPTION
        WHEN duplicate_object THEN
          NULL;
      END
      $$;
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_oa_nickname_trgm
      ON official_accounts USING gin (nickname gin_trgm_ops)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_oa_signature_trgm
      ON official_accounts USING gin (signature gin_trgm_ops)
    `);
    await db.query(`
      CREATE OR REPLACE FUNCTION search_official_accounts_fuzzy(
        search_keyword TEXT,
        limit_count INTEGER DEFAULT 1000
      )
      RETURNS TABLE (
        fakeid VARCHAR,
        score REAL
      )
      LANGUAGE sql
      AS $$
      SELECT
        oa.fakeid,
        GREATEST(
          similarity(COALESCE(oa.nickname, ''), search_keyword),
          similarity(COALESCE(oa.signature, ''), search_keyword)
        )::REAL AS score
      FROM official_accounts oa
      WHERE
        COALESCE(oa.nickname, '') % search_keyword
        OR COALESCE(oa.signature, '') % search_keyword
        OR COALESCE(oa.nickname, '') ILIKE '%' || search_keyword || '%'
        OR COALESCE(oa.signature, '') ILIKE '%' || search_keyword || '%'
      ORDER BY score DESC, oa.last_synced_at DESC NULLS LAST
      LIMIT limit_count;
      $$;
    `);

    db.release();
    fuzzySearchFunctionReady = true;
  } catch (error) {
    console.error('[搜索] 创建模糊搜索函数失败:', error);
  } finally {
    await pool.end();
  }
}

function getBaseUrl() {
  return process.env.APP_BASE_URL
    || process.env.COZE_PROJECT_DOMAIN_DEFAULT
    || (process.env.DEPLOY_RUN_PORT ? `http://localhost:${process.env.DEPLOY_RUN_PORT}` : null)
    || 'http://localhost:5000';
}

function triggerWechatBackgroundSearch(keyword: string, accountId: number, startFrom: number) {
  if (!keyword || startFrom <= 0) return;

  const baseUrl = getBaseUrl();

  fetch(`${baseUrl}/api/accounts/search/background`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keyword, accountId, startFrom }),
  })
    .then(res => res.json())
    .then(data => {
      console.log(`[微信搜索] 后台分页完成: ${keyword}`, data);
    })
    .catch(err => {
      console.error(`[微信搜索] 后台分页失败: ${keyword}`, err);
    });
}

function mergeAccounts(
  cached: Record<string, unknown>[],
  latest: Record<string, unknown>[]
): Record<string, unknown>[] {
  const merged = new Map<string, Record<string, unknown>>();

  for (const item of [...latest, ...cached]) {
    const fakeid = String(item.fakeid || '');
    if (!fakeid) continue;
    if (!merged.has(fakeid)) {
      merged.set(fakeid, item);
    }
  }

  return Array.from(merged.values());
}

// 数据库字段名转换为 camelCase
function transformAccount(item: Record<string, unknown>) {
  return {
    fakeid: item.fakeid,
    nickname: item.nickname,
    alias: item.alias,
    roundHeadImg: item.round_head_img,
    signature: item.signature,
    serviceType: item.service_type,
    verifyStatus: item.verify_status,
    lastArticleTime: item.last_article_time,
    lastSyncedAt: item.last_synced_at,
    wechatArticleCount: item.wechat_article_count,
    syncedArticleCount: item.synced_article_count,
    articleCount: item.article_count,
    // 大家拉数据 - 新字段
    fans: item.fans,
    avgTopRead: item.avg_top_read,
    avgTopPraise: item.avg_top_praise,
    weekArticles: item.week_articles,
    mpFetchSum: item.mp_fetch_sum,
    originalCount: item.original_count,
    zhuti: item.zhuti,
    industry: item.industry,
    area: item.area,
    dajialaIndex: item.dajiala_index,
    dajialaId: item.dajiala_id,
    registerTime: item.register_time,
    latestPublish: item.latest_publish,
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { keyword, forceSync, page = 1, pageSize = PAGE_SIZE } = body;

    const searchKeyword = keyword || '';
    const client = getSupabaseClient();
    const now = new Date();
    let cachedResults: Record<string, unknown>[] = [];

    // 1. 先检查本地缓存（模糊匹配）
    if (searchKeyword && !forceSync) {
      await ensureFuzzySearchFunctionExists();

      const { data: fuzzyIds, error: fuzzyError } = await client.rpc('search_official_accounts_fuzzy', {
        search_keyword: searchKeyword,
        limit_count: MAX_SEARCH_RESULTS,
      });


      if (!fuzzyError && fuzzyIds && fuzzyIds.length > 0) {
        const fakeids = fuzzyIds.map((item: { fakeid: string }) => item.fakeid);

        const BATCH_SIZE = 50;
        const allData: Record<string, unknown>[] = [];
        for (let i = 0; i < fakeids.length; i += BATCH_SIZE) {
          const batch = fakeids.slice(i, i + BATCH_SIZE);
          const { data, error } = await client
            .from('official_accounts')
            .select('*')
            .in('fakeid', batch);
          if (error) {
            console.error(`[搜索] .in() 批次查询失败 (${i}~${i + batch.length}):`, error);
          }
          if (data) allData.push(...data);
        }

        const scoreMap = new Map<string, number>(
          fuzzyIds.map((item: { fakeid: string; score: number }) => [item.fakeid, item.score || 0])
        );

        cachedResults = allData.sort((a, b) => {
          const scoreA = scoreMap.get(String(a.fakeid)) || 0;
          const scoreB = scoreMap.get(String(b.fakeid)) || 0;
          return scoreB - scoreA;
        });
      } else {
        // 回退到基础模糊匹配
        const { data, error: ilikeError } = await client
          .from('official_accounts')
          .select('*')
          .or(`nickname.ilike.%${searchKeyword}%,signature.ilike.%${searchKeyword}%`)
          .order('last_synced_at', { ascending: false })
          .limit(MAX_SEARCH_RESULTS);

        cachedResults = data || [];
      }

      // 检查关键词缓存是否有效
      const { data: keywordCacheData } = await client
        .from('search_keywords')
        .select('*')
        .eq('keyword', searchKeyword)
        .limit(1);

      const keywordCache = keywordCacheData?.[0];
      const cacheExpireTime = keywordCache 
        ? new Date(keywordCache.searched_at).getTime() + CACHE_DURATION
        : 0;
      const isCacheValid = now.getTime() <= cacheExpireTime;

      // 缓存有效，直接返回
      if (isCacheValid && cachedResults.length > 0) {
        return NextResponse.json({
          success: true,
          data: cachedResults.map(transformAccount),
          source: 'cache',
          total: cachedResults.length,
          message: '结果来自缓存',
        });
      }
    }

    // 2. 跳过大家拉 API，直接使用微信官方 API
    console.log('[搜索] 跳过大家拉，直接使用微信官方API');
    
    // 获取默认账号
    const { data: defaultAccounts } = await client
      .from('accounts')
      .select('*')
      .eq('is_default', true)
      .eq('is_valid', true)
      .limit(1);
    const defaultAccount = defaultAccounts?.[0];
    
    const wechatResult = await searchFromWechat(searchKeyword, client);

    if (wechatResult.results.length > 0) {
      const mergedResults = mergeAccounts(cachedResults, wechatResult.results);

      // 更新关键词缓存
      if (searchKeyword) {
        await client
          .from('search_keywords')
          .upsert({
            keyword: searchKeyword,
            account_id: defaultAccount?.id || 0,
            searched_at: now.toISOString(),
          }, { onConflict: 'keyword' });
      }

      const message = `找到 ${wechatResult.results.length} 个公众号`;

      return NextResponse.json({
        success: true,
        data: mergedResults.map(transformAccount),
        source: 'wechat',
        total: mergedResults.length,
        message,
      });
    }

    // 微信 API 失败，显示错误
    if (wechatResult.error) {
      return NextResponse.json({
        success: false,
        error: wechatResult.error,
      }, { status: 500 });
    }

    if (cachedResults.length > 0) {
      return NextResponse.json({
        success: true,
        data: cachedResults.map(transformAccount),
        source: 'cache',
        total: cachedResults.length,
        message: '显示缓存结果',
      });
    }

    return NextResponse.json({
      success: true,
      data: [],
      source: 'none',
      total: 0,
      message: '未找到相关公众号',
    });

  } catch (error) {
    console.error('搜索公众号失败:', error);
    return NextResponse.json({
      success: false,
      error: '搜索失败，请稍后重试',
    }, { status: 500 });
  }
}

// 大家拉搜索
async function searchFromDajiala(
  keyword: string, 
  page: number, 
  pageSize: number,
  client: ReturnType<typeof getSupabaseClient>
): Promise<{
  results: Record<string, unknown>[];
  total: number;
  hasMore: boolean;
  rateLimited?: boolean;
}> {
  try {
    const response = await fetch('https://www.dajiala.com/fbmain/search/v1/senior_search/name', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'accesstoken': DAJIALA_ACCESS_TOKEN,
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      },
      body: JSON.stringify({
        kw: keyword,
        page,
        num: pageSize,
        extra: 0,
        area: '',
        dajiala_index: '',
        fans: '0',
        filter_kw: '',
        industries: '0,',
        kw_type: 0,
        publish_total: '',
        recent: '',
        register: '',
        st: '',
        top_praise: '',
        top_read: '',
        type: '',
        zhuti: '',
      }),
      signal: AbortSignal.timeout(15000), // 15秒超时
    });

    const data = await response.json();
    
    // 检查频率限制错误
    if (data.code === 30005) {
      console.log('[大家拉搜索] 频率限制');
      return { results: [], total: 0, hasMore: false, rateLimited: true };
    }

    if (data.code !== undefined && data.code !== null && data.code !== 0) {
      console.error('[大家拉搜索] API 返回错误:', data);
      return { results: [], total: 0, hasMore: false };
    }

    const accounts = data.data?.accounts || [];
    const total = data.data?.total || 0;
    const hasMore = page * pageSize < total;

    const results: Record<string, unknown>[] = [];

    // 保存到数据库
    for (const item of accounts) {
      const fakeid = item.biz;
      if (!fakeid) continue;
      
      // 映射账号类型: 100=服务号, 其他=订阅号
      const serviceType = item.account_type === 100 ? 2 : 1;
      
      // 准备数据
      const accountData: Record<string, unknown> = {
        fakeid,
        nickname: item.mp_name || '',
        alias: item.wxid || '',
        round_head_img: item.avatar || '',
        signature: item.desc || '',
        service_type: serviceType,
        verify_status: item.zhuti ? 2 : 0,
        dajiala_id: item.mid,
        last_synced_at: new Date().toISOString(),
      };

      // 添加可选字段（如果数据库支持）
      if (item.fans !== undefined && item.fans !== null) {
        accountData.fans = typeof item.fans === 'number' ? item.fans : parseInt(String(item.fans)) || null;
      }
      if (item.avg_top_read !== undefined && item.avg_top_read !== null) {
        accountData.avg_top_read = typeof item.avg_top_read === 'number' ? item.avg_top_read : parseInt(String(item.avg_top_read)) || null;
      }
      if (item.avg_top_praise !== undefined && item.avg_top_praise !== null) {
        accountData.avg_top_praise = typeof item.avg_top_praise === 'number' ? item.avg_top_praise : parseInt(String(item.avg_top_praise)) || null;
      }
      if (item.dajiala_index !== undefined && item.dajiala_index !== null) {
        accountData.dajiala_index = typeof item.dajiala_index === 'number' ? item.dajiala_index : parseFloat(String(item.dajiala_index)) || null;
      }
      if (item.week_articles !== undefined) {
        accountData.week_articles = parseInt(String(item.week_articles)) || null;
      }
      if (item.mp_fetch_sum !== undefined) {
        accountData.mp_fetch_sum = parseInt(String(item.mp_fetch_sum)) || null;
      }
      if (item.zhuti) {
        accountData.zhuti = item.zhuti;
      }
      if (item.industry) {
        accountData.industry = item.industry;
      }
      if (item.area) {
        accountData.area = item.area;
      }
      if (item.register) {
        accountData.register_time = item.register;
      }
      if (item.lastest_publish) {
        accountData.latest_publish = item.lastest_publish;
      }

      // 过滤 null 值
      const filteredData = Object.fromEntries(
        Object.entries(accountData).filter(([_, v]) => v !== null && v !== undefined)
      );

      await client
        .from('official_accounts')
        .upsert(filteredData, { onConflict: 'fakeid' });

      // 获取保存后的完整数据
      const { data: saved } = await client
        .from('official_accounts')
        .select('*')
        .eq('fakeid', fakeid)
        .limit(1);
      
      if (saved && saved[0]) {
        results.push(saved[0]);
        
        // 如果没有 wechat_article_count，加入同步队列
        if (!saved[0].wechat_article_count) {
          try {
            const { addToSyncQueue } = await import('@/lib/article-sync-queue');
            addToSyncQueue(fakeid, String(saved[0].nickname || fakeid));
          } catch (e) {
            console.error('[搜索] 添加同步任务失败:', e);
          }
        }
      }
    }

    console.log(`[大家拉搜索] 关键词"${keyword}"找到 ${total} 个公众号`);

    return { results, total, hasMore };

  } catch (error) {
    console.error('[大家拉搜索] 请求失败:', error);
    return { results: [], total: 0, hasMore: false };
  }
}

// 微信官方搜索（作为 fallback）
async function searchFromWechat(
  keyword: string,
  client: ReturnType<typeof getSupabaseClient>
): Promise<{
  results: Record<string, unknown>[];
  error?: string;
}> {
  // 获取默认账号
  const { data: defaultAccounts } = await client
    .from('accounts')
    .select('*')
    .eq('is_default', true)
    .eq('is_valid', true)
    .limit(1);

  const defaultAccount = defaultAccounts?.[0];

  if (!defaultAccount) {
    return { results: [], error: '未配置有效账号，请在后台添加微信公众号 Cookie' };
  }

  const url = new URL('https://mp.weixin.qq.com/cgi-bin/searchbiz');
  url.searchParams.set('action', 'search_biz');
  url.searchParams.set('begin', '0');
  url.searchParams.set('count', '20');
  url.searchParams.set('query', keyword);
  url.searchParams.set('token', defaultAccount.token);
  url.searchParams.set('fingerprint', defaultAccount.fingerprint || '');
  url.searchParams.set('lang', 'zh_CN');
  url.searchParams.set('f', 'json');
  url.searchParams.set('ajax', '1');

  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Accept': '*/*',
        'Cookie': defaultAccount.cookie,
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'X-Requested-With': 'XMLHttpRequest',
      },
      signal: AbortSignal.timeout(15000),
    });

    const data = await response.json();

    // 检查账号是否失效
    if (data.base_resp?.ret === 200003) {
      await client
        .from('accounts')
        .update({ is_valid: false })
        .eq('id', defaultAccount.id);
      
      return { results: [], error: '微信账号已失效，请更新 Cookie' };
    }

    const list = data.list || [];
    const results: Record<string, unknown>[] = [];

    for (const item of list) {
      await client
        .from('official_accounts')
        .upsert({
          fakeid: item.fakeid,
          nickname: item.nickname,
          alias: item.alias || '',
          round_head_img: item.round_head_img,
          service_type: item.service_type,
          signature: item.signature,
          verify_status: item.verify_status,
          account_id: defaultAccount.id,
          last_synced_at: new Date().toISOString(),
        }, { onConflict: 'fakeid' });

      const { data: saved } = await client
        .from('official_accounts')
        .select('*')
        .eq('fakeid', item.fakeid)
        .limit(1);
      
      if (saved && saved[0]) {
        results.push(saved[0]);
        
        // 新添加的公众号，加入同步队列
        if (!saved[0].wechat_article_count) {
          try {
            const { addToSyncQueue } = await import('@/lib/article-sync-queue');
            addToSyncQueue(item.fakeid, item.nickname);
          } catch (e) {
            console.error('[微信搜索] 添加同步任务失败:', e);
          }
        }
      }
    }

    // 更新账号使用时间
    await client
      .from('accounts')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', defaultAccount.id);

    if (keyword) {
      await client
        .from('search_keywords')
        .upsert({
          keyword,
          account_id: defaultAccount.id,
          total_count: results.length,
          searched_at: new Date().toISOString(),
        }, { onConflict: 'keyword,account_id' });
    }

    if (list.length === 10) {
      console.log(`[微信搜索] ${keyword} 首页已返回，触发后台从 begin=${list.length} 继续分页`);
      triggerWechatBackgroundSearch(keyword, defaultAccount.id, list.length);
    }

    return { results };

  } catch (error) {
    console.error('[微信搜索] 请求失败:', error);
    return { results: [], error: '微信搜索请求失败' };
  }
}
