import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { logWechatRequest } from '@/lib/wechat-request-log';

// 请求频率控制 - 随机延迟防止风控
const MIN_REQUEST_INTERVAL = 5000; // 最小 5 秒
const MAX_REQUEST_INTERVAL = 30000; // 最大 30 秒
const PAGE_SIZE = 10; // 每页数量

// 获取随机延迟
const getRandomDelay = () => 
  MIN_REQUEST_INTERVAL + Math.random() * (MAX_REQUEST_INTERVAL - MIN_REQUEST_INTERVAL);

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { keyword, accountId, startFrom = 0 } = body;

    if (!keyword || !accountId) {
      return NextResponse.json({
        success: false,
        error: '缺少参数',
      }, { status: 400 });
    }

    const client = getSupabaseClient();

    // 获取账号信息
    const { data: account } = await client
      .from('accounts')
      .select('*')
      .eq('id', accountId)
      .limit(1);

    if (!account || account.length === 0) {
      return NextResponse.json({
        success: false,
        error: '账号不存在',
      }, { status: 404 });
    }

    const defaultAccount = account[0];

    // 执行后台搜索
    const allResults: Record<string, unknown>[] = [];
    let begin = startFrom; // 从指定位置开始
    let hasMore = true;

    console.log(`[后台搜索] 开始搜索关键词 "${keyword}"，从第 ${startFrom} 条开始`);

    while (hasMore) {
      const requestStartTime = Date.now();
      const url = new URL('https://mp.weixin.qq.com/cgi-bin/searchbiz');
      url.searchParams.set('action', 'search_biz');
      url.searchParams.set('begin', String(begin));
      url.searchParams.set('count', String(PAGE_SIZE));
      url.searchParams.set('query', keyword);
      url.searchParams.set('token', defaultAccount.token);
      url.searchParams.set('fingerprint', defaultAccount.fingerprint || '');
      url.searchParams.set('lang', 'zh_CN');
      url.searchParams.set('f', 'json');
      url.searchParams.set('ajax', '1');

      const requestParams = {
        action: 'search_biz',
        begin,
        count: PAGE_SIZE,
        query: keyword,
      };

      let isSuccess = false;
      let resultCount = 0;
      let lastRetCode = 0;
      let lastErrMsg = '';

      try {
        const response = await fetch(url.toString(), {
          method: 'GET',
          headers: {
            'Accept': '*/*',
            'Cookie': defaultAccount.cookie,
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'X-Requested-With': 'XMLHttpRequest',
          },
        });

        const data = await response.json();
        lastRetCode = data.base_resp?.ret || 0;
        lastErrMsg = data.base_resp?.err_msg || '';
        
        // 检查账号是否失效
        if (data.base_resp?.ret === 200003) {
          await client
            .from('accounts')
            .update({ is_valid: false })
            .eq('id', defaultAccount.id);
          
          await logWechatRequest(
            {
              requestType: 'search',
              accountId: defaultAccount.id,
              keyword,
              requestUrl: url.toString(),
              requestParams,
            },
            {
              responseStatus: response.status,
              wechatRetCode: data.base_resp?.ret,
              wechatErrMsg: lastErrMsg,
              isSuccess: false,
              durationMs: Date.now() - requestStartTime,
              errorMessage: '账号已失效（后台搜索）',
            }
          );
          break;
        }

        const list = data.list || [];
        isSuccess = data.base_resp?.ret === 0;
        resultCount = list.length;
        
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
            }, { onConflict: 'fakeid' });

          const { data: saved } = await client
            .from('official_accounts')
            .select('*')
            .eq('fakeid', item.fakeid)
            .limit(1);
          
          if (saved && saved[0]) {
            allResults.push(saved[0]);
          }
        }

        hasMore = list.length === PAGE_SIZE;
        begin += PAGE_SIZE;
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : '请求失败';
        isSuccess = false;
        hasMore = false;
        
        await logWechatRequest(
          {
            requestType: 'search',
            accountId: defaultAccount.id,
            keyword,
            requestUrl: url.toString(),
            requestParams,
          },
          {
            wechatRetCode: lastRetCode,
            wechatErrMsg: lastErrMsg,
            isSuccess: false,
            resultCount,
            durationMs: Date.now() - requestStartTime,
            errorMessage: errorMsg,
          }
        );
        break;
      }

      // 记录请求日志
      await logWechatRequest(
        {
          requestType: 'search',
          accountId: defaultAccount.id,
          keyword,
          requestUrl: url.toString(),
          requestParams,
        },
        {
          wechatRetCode: lastRetCode,
          wechatErrMsg: lastErrMsg,
          isSuccess,
          resultCount,
          durationMs: Date.now() - requestStartTime,
        }
      );

      if (hasMore) {
        const delay = getRandomDelay();
        console.log(`[后台搜索] 等待 ${(delay / 1000).toFixed(1)} 秒后继续...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    // 更新关键词缓存（包含本次获取的所有结果）
    const finalCount = startFrom + allResults.length;
    await client
      .from('search_keywords')
      .upsert({
        keyword: keyword,
        account_id: defaultAccount.id,
        total_count: finalCount,
        searched_at: new Date().toISOString(),
      }, { onConflict: 'keyword,account_id' });

    console.log(`[后台搜索] 关键词 "${keyword}" 完成，本次获取 ${allResults.length} 个，总计 ${finalCount} 个公众号`);

    // 自动同步大家拉数据（后台异步执行，不阻塞响应）
    if (allResults.length > 0) {
      const baseUrl = process.env.APP_BASE_URL || process.env.COZE_PROJECT_DOMAIN_DEFAULT || 'http://localhost:5000';
      
      // 异步调用大家拉搜索API，丰富公众号数据
      fetch(`${baseUrl}/api/admin/sources/dajiala-search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyword }),
      }).then(res => res.json())
        .then(data => {
          console.log(`[后台搜索] 大家拉数据同步完成:`, data.enrichedCount || 0, '个公众号');
        })
        .catch(err => {
          console.error('[后台搜索] 大家拉数据同步失败:', err);
        });
    }

    return NextResponse.json({
      success: true,
      keyword,
      fetchedCount: allResults.length,
      totalCount: finalCount,
      message: '后台搜索完成',
    });

  } catch (error) {
    console.error('[后台搜索] 失败:', error);
    return NextResponse.json({
      success: false,
      error: '后台搜索失败',
    }, { status: 500 });
  }
}
