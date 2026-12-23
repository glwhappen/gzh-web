import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

// 大家拉搜索 API - 用于丰富公众号数据
export async function POST(request: NextRequest) {
  try {
    const body = await request.json() || {};
    const { keyword, fakeid, wxid } = body;

    if (!keyword && !fakeid && !wxid) {
      return NextResponse.json({
        success: false,
        error: '请提供 keyword、fakeid 或 wxid 参数',
      }, { status: 400 });
    }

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

    // 确定搜索关键词
    let searchKeyword = keyword;
    let targetFakeid = fakeid;

    // 如果只提供了 fakeid，先查询数据库获取公众号名称或微信号
    if (!searchKeyword && targetFakeid) {
      const { data: account } = await client
        .from('official_accounts')
        .select('nickname, alias')
        .eq('fakeid', targetFakeid)
        .single();
      
      if (account) {
        // 优先使用微信号搜索（更准确）
        searchKeyword = account.alias || account.nickname;
      }
    }

    // 如果提供了微信号，直接用它搜索
    if (wxid) {
      searchKeyword = wxid;
    }

    if (!searchKeyword) {
      return NextResponse.json({
        success: false,
        error: '无法确定搜索关键词',
      }, { status: 400 });
    }

    console.log(`[大家拉搜索] 搜索关键词: ${searchKeyword}`);

    // 调用大家拉搜索 API
    const response = await fetch(`${config.baseUrl || 'https://www.dajiala.com'}/fbmain/search/v1/senior_search/name`, {
      method: 'POST',
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'AccessToken': accessToken,
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      },
      body: JSON.stringify({
        kw: searchKeyword,
        page: 1,
        num: 10,
        extra: 0,
        area: '',
        dajiala_index: '',
        fans: '',
        filter_kw: '',
        industries: '0,',
        kw_type: '0',
        publish_total: '',
        recent: '',
        register: '',
        st: '',
        top_praise: '',
        top_read: '',
        type: '',
        zhuti: '',
      }),
    });

    const data = await response.json();
    
    if (data.error_code !== 0) {
      return NextResponse.json({
        success: false,
        error: data.msg || '搜索失败',
      }, { status: 500 });
    }

    const accounts = data?.data?.accounts || [];
    const total = data?.data?.total || 0;

    if (accounts.length === 0) {
      return NextResponse.json({
        success: true,
        message: '未找到匹配的公众号',
        total: 0,
        enrichedCount: 0,
      });
    }

    // 保存/更新所有搜索结果
    let enrichedCount = 0;
    let createdCount = 0;
    const enrichedAccounts = [];

    for (const account of accounts) {
      // 尝试通过微信号、大家拉ID或名称匹配
      const { data: existing } = await client
        .from('official_accounts')
        .select('fakeid, nickname, alias')
        .or(`alias.eq.${account.wxid},dajiala_id.eq.${account.mid},nickname.eq.${account.mp_name}`)
        .limit(1);

      const dajialaData = {
        dajiala_id: account.mid,
        fans: String(account.fans || ''),
        avg_readnum: String(account.avg_top_read || ''),
        avg_praise: String(account.avg_top_praise || ''),
        dajiala_index: String(account.dajiala_index || ''),
        register_time: account.register,
        latest_publish: account.lastest_publish,
      };

      if (existing && existing.length > 0) {
        // 更新现有公众号的扩展数据
        const updateResult = await client
          .from('official_accounts')
          .update(dajialaData)
          .eq('fakeid', existing[0].fakeid);

        if (!updateResult.error) {
          enrichedCount++;
          enrichedAccounts.push({
            fakeid: existing[0].fakeid,
            nickname: existing[0].nickname,
            isNew: false,
            dajialaData: {
              fans: account.fans,
              avgReadnum: account.avg_top_read,
              avgPraise: account.avg_top_praise,
              dajialaIndex: account.dajiala_index,
            },
          });
        }
      } else {
        // 创建新公众号记录（使用临时 fakeid）
        const tempFakeid = `dajiala_${account.mid}`;
        
        const createResult = await client
          .from('official_accounts')
          .insert({
            fakeid: tempFakeid,
            nickname: account.mp_name,
            alias: account.wxid,
            round_head_img: account.mp_head_img || '',
            signature: account.signature || '',
            service_type: account.service_type || 1,
            verify_status: account.verify_status || 0,
            last_synced_at: new Date().toISOString(),
            ...dajialaData,
          });

        if (!createResult.error) {
          createdCount++;
          enrichedAccounts.push({
            fakeid: tempFakeid,
            nickname: account.mp_name,
            isNew: true,
            dajialaData: {
              fans: account.fans,
              avgReadnum: account.avg_top_read,
              avgPraise: account.avg_top_praise,
              dajialaIndex: account.dajiala_index,
            },
          });
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: `搜索到 ${total} 个公众号，更新 ${enrichedCount} 个，新增 ${createdCount} 个`,
      total,
      enrichedCount,
      createdCount,
      enrichedAccounts,
      searchKeyword,
    });

  } catch (error) {
    console.error('[大家拉搜索] 失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '搜索失败',
    }, { status: 500 });
  }
}
