import { NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { createDajialaSyncTasks } from '@/lib/task-manager';

export async function GET(request: Request) {
  const supabase = getSupabaseClient();
  try {
    const { searchParams } = new URL(request.url);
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
      return NextResponse.json({
        success: false,
        error: error.message,
      });
    }

    // 转换字段名
    const transformedData = (data || []).map((item: Record<string, unknown>) => ({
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
      wechatArticleCount: item.wechat_article_count,
      syncedArticleCount: item.synced_article_count,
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
      registerTime: item.register_time,
      latestPublish: item.latest_publish,
      // 兼容旧字段
      avgReadnum: item.avg_top_read || item.avg_readnum,
      avgPraise: item.avg_top_praise || item.avg_praise,
    }));

    // 异步检查并补充缺少大家拉数据的公众号（不阻塞主请求）
    enrichMissingDajialaData(transformedData, supabase).catch(err => {
      console.error('补充大家拉数据失败:', err);
    });

    // 获取文章统计信息（直接从数据库查询，更准确）
    const { count: syncedCount, error: articleCountError } = await supabase
      .from('articles')
      .select('*', { count: 'exact', head: true });

    // 使用 RPC 获取官方文章总数（更高效）
    const { data: sumData, error: sumError } = await supabase.rpc('get_wechat_article_sum');

    if (articleCountError) {
      console.error('获取文章统计失败:', articleCountError);
    }
    if (sumError) {
      console.error('获取官方文章数失败:', sumError);
    }

    const totalSyncedArticles = syncedCount || 0;
    const totalWechatArticles = sumData || 0;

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
        totalSyncedArticles,
        totalWechatArticles,
      },
    });
  } catch (error) {
    console.error('API 错误:', error);
    return NextResponse.json({
      success: false,
      error: '服务器错误',
    }, { status: 500 });
  }
}

/**
 * 异步检查并补充缺少大家拉数据的公众号
 * 不阻塞主请求，控制频率避免被封控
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
    // 找出缺少大家拉数据的公众号（fans 和 avgReadnum 都为空）
    const missingDataAccounts = accounts.filter(
      acc => !acc.fans && !acc.avgReadnum && !acc.dajialaIndex
    );

    if (missingDataAccounts.length === 0) {
      return;
    }

    // 检查是否已有大量待处理的任务，避免创建太多
    const { count: pendingCount } = await supabase
      .from('task_queue')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending');

    // 如果待处理任务超过 50 个，不再创建新任务
    if (pendingCount && pendingCount > 50) {
      console.log(`[补充数据] 待处理任务过多(${pendingCount}个)，跳过创建`);
      return;
    }

    // 每次最多创建 3 个任务，控制频率
    const accountsToEnrich = missingDataAccounts.slice(0, 3);

    for (const account of accountsToEnrich) {
      // 检查是否已有该公众号的待处理任务
      const { data: existingTask } = await supabase
        .from('task_queue')
        .select('id')
        .eq('related_id', account.fakeid)
        .eq('task_type', 'dajiala_sync')
        .eq('status', 'pending')
        .maybeSingle();

      if (existingTask) {
        continue; // 已有待处理任务，跳过
      }

      // 创建大家拉同步任务
      await createDajialaSyncTasks({
        keyword: account.nickname,
        fakeid: account.fakeid,
        wxid: account.alias,
        totalPages: 1,
        delayBetweenPages: 60, // 60秒延迟，避免频繁请求
      });

      console.log(`[补充数据] 为 ${account.nickname} 创建大家拉同步任务`);
    }
  } catch (error) {
    console.error('enrichMissingDajialaData 错误:', error);
  }
}
