import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

// 微信文章列表接口
const WECHAT_ARTICLES_URL = 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish';

interface WeChatArticlesResponse {
  base_resp: {
    ret: number;
    err_msg: string;
  };
  publish_page: string;
}

// 解析文章列表响应，获取总数
function parseArticlesResponse(response: WeChatArticlesResponse): number {
  const publishPage = JSON.parse(response.publish_page);
  return publishPage.total_count || 0;
}

// 从微信API获取文章总数（只请求第一页）
async function fetchArticleCount(
  fakeid: string,
  cookie: string,
  token: string,
  fingerprint: string
): Promise<{ count: number; error?: string }> {
  const url = new URL(WECHAT_ARTICLES_URL);
  url.searchParams.set('sub', 'list');
  url.searchParams.set('search_field', 'null');
  url.searchParams.set('begin', '0');
  url.searchParams.set('count', '1'); // 只请求1条，减少数据量
  url.searchParams.set('query', '');
  url.searchParams.set('fakeid', fakeid);
  url.searchParams.set('type', '101_1');
  url.searchParams.set('free_publish_type', '1');
  url.searchParams.set('sub_action', 'list_ex');
  url.searchParams.set('fingerprint', fingerprint || '');
  url.searchParams.set('token', token);
  url.searchParams.set('lang', 'zh_CN');
  url.searchParams.set('f', 'json');
  url.searchParams.set('ajax', '1');

  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Accept': '*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Cookie': cookie,
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });

    if (!response.ok) {
      return { count: 0, error: `HTTP ${response.status}` };
    }

    const data: WeChatArticlesResponse = await response.json();

    if (data.base_resp.ret === 200003) {
      return { count: 0, error: 'ACCOUNT_INVALID' };
    }

    if (data.base_resp.ret !== 0) {
      // 检测频率控制错误
      if (data.base_resp.err_msg?.includes('freq control')) {
        return { count: 0, error: 'FREQ_CONTROL' };
      }
      return { count: 0, error: data.base_resp.err_msg || '微信API错误' };
    }

    const totalCount = parseArticlesResponse(data);
    return { count: totalCount };
  } catch (error) {
    return { count: 0, error: error instanceof Error ? error.message : '请求失败' };
  }
}

// POST - 批量补充文章总数
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const limit = body.limit || 100; // 每次最多处理多少个
    const delay = body.delay || 3000; // 请求间隔（毫秒）

    const client = getSupabaseClient();

    // 获取微信账号配置
    const { data: account, error: accountError } = await client
      .from('accounts')
      .select('*')
      .eq('is_valid', true)
      .order('last_used_at', { ascending: false })
      .limit(1)
      .single();

    if (accountError || !account) {
      return NextResponse.json({ 
        success: false, 
        error: '没有可用的微信账号' 
      }, { status: 400 });
    }

    // 获取没有 wechat_article_count 的公众号
    const { data: officialAccounts, error: oaError } = await client
      .from('official_accounts')
      .select('fakeid, nickname')
      .is('wechat_article_count', null)
      .limit(limit);

    if (oaError) {
      return NextResponse.json({ 
        success: false, 
        error: '查询公众号失败' 
      }, { status: 500 });
    }

    if (!officialAccounts || officialAccounts.length === 0) {
      return NextResponse.json({ 
        success: true, 
        message: '所有公众号都已有文章总数',
        processed: 0 
      });
    }

    console.log(`[补充文章总数] 开始处理 ${officialAccounts.length} 个公众号...`);

    const results = [];
    let successCount = 0;
    let failCount = 0;

    for (const oa of officialAccounts) {
      console.log(`[补充文章总数] 处理 ${oa.nickname} (${oa.fakeid})...`);

      const result = await fetchArticleCount(
        oa.fakeid,
        account.cookie,
        account.token,
        account.fingerprint || ''
      );

      if (result.error) {
        console.log(`[补充文章总数] ${oa.nickname} 失败: ${result.error}`);
        failCount++;

        // 如果账号失效，标记并退出
        if (result.error === 'ACCOUNT_INVALID') {
          await client
            .from('accounts')
            .update({ is_valid: false })
            .eq('id', account.id);
          
          return NextResponse.json({
            success: false,
            error: '微信账号已失效',
            processed: results.length,
            results,
          });
        }

        // 如果遇到频率控制，等待 60 秒后继续
        if (result.error === 'FREQ_CONTROL') {
          console.log('[补充文章总数] 遇到频率控制，等待 60 秒后继续...');
          await new Promise(resolve => setTimeout(resolve, 60000));
          // 不计入失败，下次重试
          failCount--;
        }
      } else {
        // 更新数据库
        await client
          .from('official_accounts')
          .update({ wechat_article_count: result.count })
          .eq('fakeid', oa.fakeid);

        console.log(`[补充文章总数] ${oa.nickname}: ${result.count} 篇文章`);
        successCount++;

        results.push({
          fakeid: oa.fakeid,
          nickname: oa.nickname,
          count: result.count,
        });
      }

      // 延迟，避免风控
      if (officialAccounts.indexOf(oa) < officialAccounts.length - 1) {
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    // 更新账号最后使用时间
    await client
      .from('accounts')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', account.id);

    return NextResponse.json({
      success: true,
      message: `处理完成: 成功 ${successCount}, 失败 ${failCount}`,
      processed: results.length,
      successCount,
      failCount,
      results,
    });

  } catch (error) {
    console.error('[补充文章总数] 错误:', error);
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : '未知错误' 
    }, { status: 500 });
  }
}

// GET - 获取统计信息
export async function GET() {
  try {
    const client = getSupabaseClient();

    // 使用 RPC 函数获取带统计的公众号列表（复用已有函数）
    const { data, error } = await client.rpc('get_official_accounts_with_count', {
      p_page: 1,
      p_page_size: 10000, // 获取足够多的数据来计算统计
      p_sort_by: 'lastSyncedAt',
      p_sort_order: 'desc',
      p_service_type: null,
      p_verify_status: null,
    });

    if (error) {
      console.error('获取统计失败:', error);
      return NextResponse.json({ 
        success: false, 
        error: error.message 
      }, { status: 500 });
    }

    const total = data?.length || 0;
    const hasCount = data?.filter((s: Record<string, unknown>) => s.wechat_article_count !== null).length || 0;
    const noCount = total - hasCount;

    // 计算文章统计
    const totalSyncedArticles = data?.reduce((sum: number, s: Record<string, unknown>) => sum + ((s.article_count as number) || 0), 0) || 0;
    const totalWechatArticles = data?.reduce((sum: number, s: Record<string, unknown>) => sum + ((s.wechat_article_count as number) || 0), 0) || 0;

    return NextResponse.json({
      success: true,
      total,
      hasArticleCount: hasCount,
      needSync: noCount,
      progress: total > 0 ? `${((hasCount / total) * 100).toFixed(1)}%` : '0%',
      articleStats: {
        totalSyncedArticles,
        totalWechatArticles,
      },
    });

  } catch (error) {
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : '未知错误' 
    }, { status: 500 });
  }
}
