import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

// 大家拉排行榜同步
export async function POST(request: NextRequest) {
  try {
    const body = await request.json() || {};
    const { page = 1, pageSize = 50, industryId = 26, dateType = 1, ts } = body;

    const client = getSupabaseClient();

    // 获取大家拉数据源配置
    const { data: source } = await client
      .from('api_sources')
      .select('*')
      .eq('type', 'dajiala_rank')
      .eq('is_active', true)
      .limit(1);

    if (!source || source.length === 0) {
      return NextResponse.json({
        success: false,
        error: '大家拉数据源未配置',
      }, { status: 400 });
    }

    const config = source[0].config as { baseUrl?: string; accessToken?: string };
    const accessToken = config.accessToken;
    
    if (!accessToken) {
      return NextResponse.json({
        success: false,
        error: '大家拉 accessToken 未配置',
      }, { status: 400 });
    }

    // 使用传入的日期或默认使用 7 天前的日期（确保有数据）
    const syncDate = ts || (() => {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      return d.toISOString().split('T')[0];
    })();

    // 构建请求 URL
    const url = new URL(`${config.baseUrl || 'https://www.dajiala.com'}/fbmain/rank/v1/common`);
    url.searchParams.set('keyword', '');
    url.searchParams.set('dateType', String(dateType));
    url.searchParams.set('ts', syncDate);
    url.searchParams.set('page', String(page));
    url.searchParams.set('industry_id', String(industryId));
    url.searchParams.set('area_id', '');

    console.log(`[大家拉同步] 开始同步第 ${page} 页数据，日期: ${syncDate}...`);

    // 请求大家拉 API
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'AccessToken': accessToken,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      },
    });

    const data = await response.json();
    const items = data?.data?.data || [];
    const total = data?.data?.total || 0;

    if (items.length === 0) {
      return NextResponse.json({
        success: true,
        message: '没有更多数据',
        syncedCount: 0,
        total,
      });
    }

    // 同步数据到公众号表
    let matchedCount = 0;
    let newCount = 0;

    for (const item of items) {
      // 通过微信号匹配
      const wxid = item.wxid;
      const mpName = item.mp_name;

      // 尝试通过微信号或名称匹配
      const { data: existing } = await client
        .from('official_accounts')
        .select('fakeid, nickname, alias')
        .or(`alias.eq.${wxid},nickname.eq.${mpName}`)
        .limit(1);

      if (existing && existing.length > 0) {
        // 更新现有公众号的扩展数据
        await client
          .from('official_accounts')
          .update({
            dajiala_id: item.id,
            avg_readnum: item.avg_readnum,
            total_likes: item.zan_total,
            dajiala_index: item.dajiala_index,
            external_data: {
              dajiala: {
                rank: item.rank,
                avgTopReadnum: item.avg_top_readnum,
                postTotal: item.post_total,
                realIndex: item.real_index,
                originalIndex: item.original_index,
                syncedAt: new Date().toISOString(),
              }
            }
          })
          .eq('fakeid', existing[0].fakeid);
        matchedCount++;
      } else {
        // 创建新公众号记录（仅保存基础信息）
        await client
          .from('official_accounts')
          .upsert({
            fakeid: `dajiala_${item.id}`,
            nickname: item.mp_name,
            alias: item.wxid,
            round_head_img: item.avatar,
            dajiala_id: item.id,
            avg_readnum: item.avg_readnum,
            total_likes: item.zan_total,
            dajiala_index: item.dajiala_index,
            external_data: {
              dajiala: {
                rank: item.rank,
                avgTopReadnum: item.avg_top_readnum,
                postTotal: item.post_total,
                realIndex: item.real_index,
                originalIndex: item.original_index,
                syncedAt: new Date().toISOString(),
              }
            }
          }, { onConflict: 'fakeid' });
        newCount++;
      }
    }

    // 更新数据源同步时间
    await client
      .from('api_sources')
      .update({ last_synced_at: new Date().toISOString() })
      .eq('id', source[0].id);

    console.log(`[大家拉同步] 第 ${page} 页完成: 匹配 ${matchedCount} 个, 新增 ${newCount} 个`);

    return NextResponse.json({
      success: true,
      message: `同步完成`,
      syncedCount: items.length,
      matchedCount,
      newCount,
      total,
      page,
      hasMore: page * pageSize < total,
    });

  } catch (error) {
    console.error('[大家拉同步] 失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '同步失败',
    }, { status: 500 });
  }
}
