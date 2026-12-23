import { NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { createDajialaSyncTasks } from '@/lib/task-manager';
import { Pool } from 'pg';

let searchFunctionCreated = false;

function getBaseUrl() {
  return process.env.APP_BASE_URL
    || process.env.COZE_PROJECT_DOMAIN_DEFAULT
    || (process.env.PORT ? `http://127.0.0.1:${process.env.PORT}` : null)
    || 'http://127.0.0.1:5000';
}

async function ensureSearchFunctionExists() {
  if (searchFunctionCreated) return;

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    const client = await pool.connect();
    
    await client.query(`DROP FUNCTION IF EXISTS search_official_accounts_weighted(text, integer)`);
    
    await client.query(`
      CREATE OR REPLACE FUNCTION search_official_accounts_weighted(
        search_keyword TEXT,
        limit_count INTEGER DEFAULT 20
      )
      RETURNS TABLE (
        fakeid VARCHAR,
        nickname VARCHAR,
        alias VARCHAR,
        round_head_img TEXT,
        service_type INTEGER,
        signature TEXT,
        verify_status INTEGER,
        account_id INTEGER,
        last_article_time TIMESTAMP WITH TIME ZONE,
        last_synced_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE,
        dajiala_id INTEGER,
        fans BIGINT,
        avg_top_read INTEGER,
        avg_top_praise INTEGER,
        dajiala_index REAL,
        week_articles INTEGER,
        mp_fetch_sum INTEGER,
        original_count INTEGER,
        register_time VARCHAR,
        latest_publish VARCHAR,
        zhuti VARCHAR,
        industry VARCHAR,
        area VARCHAR,
        qrcode TEXT,
        wechat_article_count INTEGER,
        synced_article_count INTEGER,
        is_syncing BOOLEAN
      )
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RETURN QUERY
        SELECT 
          oa.fakeid,
          oa.nickname,
          oa.alias,
          oa.round_head_img,
          oa.service_type,
          oa.signature,
          oa.verify_status,
          oa.account_id,
          oa.last_article_time,
          oa.last_synced_at,
          oa.created_at,
          oa.dajiala_id,
          oa.fans,
          oa.avg_top_read,
          oa.avg_top_praise,
          oa.dajiala_index,
          oa.week_articles,
          oa.mp_fetch_sum,
          oa.original_count,
          oa.register_time,
          oa.latest_publish,
          oa.zhuti,
          oa.industry,
          oa.area,
          oa.qrcode,
          oa.wechat_article_count,
          oa.synced_article_count,
          oa.is_syncing
        FROM official_accounts oa
        WHERE 
          oa.nickname ILIKE '%' || search_keyword || '%'
          OR oa.alias ILIKE '%' || search_keyword || '%'
          OR oa.signature ILIKE '%' || search_keyword || '%'
        ORDER BY
          CASE
            WHEN oa.nickname ILIKE '%' || search_keyword || '%' THEN 3
            WHEN oa.alias ILIKE '%' || search_keyword || '%' THEN 2
            WHEN oa.signature ILIKE '%' || search_keyword || '%' THEN 1
            ELSE 0
          END DESC,
          oa.wechat_article_count DESC NULLS LAST,
          oa.last_synced_at DESC NULLS LAST
        LIMIT limit_count;
      END;
      $$;
    `);

    client.release();
    searchFunctionCreated = true;
    console.log('[搜索] 加权搜索函数创建成功');
  } catch (error) {
    console.error('[搜索] 创建函数失败:', error);
  } finally {
    await pool.end();
  }
}

/**
 * RESTful API: 公众号资源
 * 
 * GET /api/official-accounts - 获取公众号列表
 * GET /api/official-accounts?search=xxx - 搜索公众号
 * GET /api/official-accounts?fakeid=xxx - 获取单个公众号
 */
export async function GET(request: Request) {
  const supabase = getSupabaseClient();
  const { searchParams } = new URL(request.url);
  
  const search = searchParams.get('search');
  const fakeid = searchParams.get('fakeid');
  
  // 获取单个公众号详情
  if (fakeid && !search) {
    return getOfficialAccount(fakeid, supabase);
  }
  
  // 搜索公众号
  if (search) {
    return searchOfficialAccounts(search, supabase);
  }
  
  // 获取公众号列表
  return listOfficialAccounts(searchParams, supabase);
}

/**
 * 搜索公众号
 */
async function searchOfficialAccounts(keyword: string, supabase: ReturnType<typeof getSupabaseClient>) {
  try {
    // 确保搜索函数存在
    await ensureSearchFunctionExists();

    // 1. 检查缓存 - 搜索标题、别名和描述，并按权重排序
    const { data: existingAccounts, error: searchError } = await supabase
      .rpc('search_official_accounts_weighted', {
        search_keyword: keyword,
        limit_count: 20
      });

    if (searchError) {
      console.error('搜索失败:', searchError);
      // 如果 RPC 函数不存在，降级到普通搜索
      const { data: fallbackAccounts, error: fallbackError } = await supabase
        .from('official_accounts')
        .select(`
          *,
          accounts:account_id (name, is_valid)
        `)
        .or(`nickname.ilike.%${keyword}%,alias.ilike.%${keyword}%,signature.ilike.%${keyword}%`)
        .limit(20);

      if (fallbackError) {
        console.error('降级搜索失败:', fallbackError);
        return NextResponse.json({ error: '搜索失败' }, { status: 500 });
      }

      if (fallbackAccounts && fallbackAccounts.length > 0) {
        return NextResponse.json({
          success: true,
          source: 'cache',
          data: fallbackAccounts.map(transformAccount),
        });
      }
    }

    // 如果有缓存结果，直接返回
    if (existingAccounts && existingAccounts.length > 0) {
      return NextResponse.json({
        success: true,
        source: 'cache',
        data: existingAccounts.map(transformAccount),
      });
    }

    // 2. 无缓存，复用统一搜索接口（支持后台慢慢拉取后续分页）
    const response = await fetch(`${getBaseUrl()}/api/accounts/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        keyword,
        page: 1,
        pageSize: 20,
      }),
    });

    const result = await response.json();
    if (!response.ok || !result?.success) {
      return NextResponse.json({
        success: false,
        error: result?.error || '搜索失败',
      }, { status: response.status || 500 });
    }

    return NextResponse.json({
      success: true,
      source: result.source || 'wechat',
      data: (result.data || []).map(transformAccount),
      message: result.message,
      hasMore: result.hasMore,
    });
  } catch (error) {
    console.error('搜索错误:', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}

/**
 * 获取单个公众号
 */
async function getOfficialAccount(fakeid: string, supabase: ReturnType<typeof getSupabaseClient>) {
  const { data, error } = await supabase
    .from('official_accounts')
    .select(`
      *,
      accounts:account_id (name, is_valid)
    `)
    .eq('fakeid', fakeid)
    .single();

  if (error || !data) {
    return NextResponse.json({ error: '公众号不存在' }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    data: transformAccount(data),
  });
}

/**
 * 获取公众号列表
 */
async function listOfficialAccounts(
  searchParams: URLSearchParams,
  supabase: ReturnType<typeof getSupabaseClient>
) {
  try {
    const page = parseInt(searchParams.get('page') || '1');
    const pageSize = parseInt(searchParams.get('pageSize') || '12');
    const sortBy = searchParams.get('sortBy') || 'lastSyncedAt';
    const sortOrder = searchParams.get('sortOrder') || 'desc';
    const serviceType = searchParams.get('serviceType');
    const verifyStatus = searchParams.get('verifyStatus');

    // 获取总数
    let countQuery = supabase
      .from('official_accounts')
      .select('*', { count: 'exact', head: true });

    if (serviceType) {
      countQuery = countQuery.eq('service_type', parseInt(serviceType));
    }
    if (verifyStatus) {
      countQuery = countQuery.eq('verify_status', parseInt(verifyStatus));
    }

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error('获取总数失败:', countError);
    }

    // 调用 RPC 函数获取带文章数的公众号列表
    const { data, error } = await supabase.rpc('get_official_accounts_with_count', {
      p_page: page,
      p_page_size: pageSize,
      p_sort_by: sortBy,
      p_sort_order: sortOrder,
      p_service_type: serviceType ? parseInt(serviceType) : null,
      p_verify_status: verifyStatus ? parseInt(verifyStatus) : null,
    });

    if (error) {
      console.error('获取公众号列表失败:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // 转换字段名
    const transformedData = (data || []).map(transformAccount);

    // 异步检查并补充缺少大家拉数据的公众号（不阻塞主请求）
    enrichMissingDajialaData(transformedData, supabase).catch(err => {
      console.error('补充大家拉数据失败:', err);
    });

    // 只计数，不让 PostgREST 处理文章正文等大字段。
    const { count: syncedCount } = await supabase
      .from('articles')
      .select('id', { count: 'exact', head: true });

    const { data: sumData } = await supabase.rpc('get_wechat_article_sum');

    return NextResponse.json({
      success: true,
      data: transformedData,
      pagination: {
        page,
        pageSize,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / pageSize),
      },
      stats: {
        totalSyncedArticles: syncedCount || 0,
        totalWechatArticles: sumData || 0,
      },
    });
  } catch (error) {
    console.error('API 错误:', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}

/**
 * 转换数据库字段为前端字段
 */
function transformAccount(item: Record<string, unknown>) {
  return {
    fakeid: item.fakeid,
    nickname: item.nickname,
    alias: item.alias,
    roundHeadImg: item.round_head_img,
    serviceType: item.service_type,
    signature: item.signature,
    verifyStatus: item.verify_status,
    lastArticleTime: item.last_article_time,
    lastSyncedAt: item.last_synced_at,
    articleCount: item.article_count || 0,
    contentCount: item.content_count || 0,
    wechatArticleCount: item.wechat_article_count,
    syncedArticleCount: item.synced_article_count,
    // 大家拉数据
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
    registerTime: item.register_time,
    latestPublish: item.latest_publish,
    // 兼容旧字段
    avgReadnum: item.avg_top_read || item.avg_readnum,
    avgPraise: item.avg_top_praise || item.avg_praise,
  };
}

/**
 * 异步检查并补充缺少大家拉数据的公众号
 */
async function enrichMissingDajialaData(
  accounts: Array<{
    fakeid: string;
    nickname: string;
    alias?: string;
    fans?: string | null;
    avgReadnum?: string | null;
    dajialaIndex?: string | null;
  }>,
  supabase: ReturnType<typeof getSupabaseClient>
) {
  try {
    const missingDataAccounts = accounts.filter(
      acc => !acc.fans && !acc.avgReadnum && !acc.dajialaIndex
    );

    if (missingDataAccounts.length === 0) return;

    const { count: pendingCount } = await supabase
      .from('task_queue')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending');

    if (pendingCount && pendingCount > 50) {
      console.log(`[补充数据] 待处理任务过多(${pendingCount}个)，跳过创建`);
      return;
    }

    const accountsToEnrich = missingDataAccounts.slice(0, 3);

    for (const account of accountsToEnrich) {
      const { data: existingTask } = await supabase
        .from('task_queue')
        .select('id')
        .eq('related_id', account.fakeid)
        .eq('task_type', 'dajiala_sync')
        .eq('status', 'pending')
        .maybeSingle();

      if (existingTask) continue;

      await createDajialaSyncTasks({
        keyword: account.nickname,
        fakeid: account.fakeid,
        wxid: account.alias,
        totalPages: 1,
        delayBetweenPages: 60,
      });

      console.log(`[补充数据] 为 ${account.nickname} 创建大家拉同步任务`);
    }
  } catch (error) {
    console.error('enrichMissingDajialaData 错误:', error);
  }
}
