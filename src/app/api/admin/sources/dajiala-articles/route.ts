import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

const DAJIALA_BASE_URL = 'https://www.dajiala.com';

interface DajialaArticle {
  title: string;
  href: string;
  read?: number;
  zan?: number;
  position?: string;
  title_id?: string;
}

interface DajialaResponse {
  code: number;
  message: string;
  data?: {
    total?: number;
    mp_update_time?: string;
    article_list?: Array<{
      articles?: DajialaArticle[];
    }>;
  };
}

// 检查是否是真正的微信 fakeid
function isRealFakeid(fakeid: string | null): boolean {
  if (!fakeid) return false;
  // 真正的微信 fakeid 是 base64 编码的，不是 dajiala_xxx 格式
  return !fakeid.startsWith('dajiala_');
}

// 通过公众号名称搜索微信获取真正的 fakeid
async function searchWechatForFakeid(
  nickname: string,
  client: ReturnType<typeof getSupabaseClient>
): Promise<string | null> {
  // 获取默认账号
  const { data: defaultAccount } = await client
    .from('accounts')
    .select('id, cookie, token, fingerprint, is_valid')
    .eq('is_default', true)
    .eq('is_valid', true)
    .limit(1)
    .single();

  if (!defaultAccount) {
    console.log(`[搜索微信] 没有可用的默认账号`);
    return null;
  }

  // 调用微信搜索 API
  const url = new URL('https://mp.weixin.qq.com/cgi-bin/searchbiz');
  url.searchParams.set('action', 'search_biz');
  url.searchParams.set('begin', '0');
  url.searchParams.set('count', '10');
  url.searchParams.set('query', nickname);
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
    });

    const data = await response.json();
    const retCode = data.base_resp?.ret || 0;

    if (retCode !== 0) {
      console.log(`[搜索微信] 搜索失败: ret=${retCode}`);
      return null;
    }

    const results = data.records || [];
    
    // 尝试精确匹配名称
    const exactMatch = results.find((r: { nickname?: string }) => 
      r.nickname === nickname
    );
    
    if (exactMatch) {
      console.log(`[搜索微信] 找到精确匹配: ${nickname} -> ${exactMatch.fakeid}`);
      return exactMatch.fakeid;
    }

    // 没有精确匹配，返回第一个结果
    if (results.length > 0) {
      console.log(`[搜索微信] 没有精确匹配，使用第一个结果: ${results[0].nickname} -> ${results[0].fakeid}`);
      return results[0].fakeid;
    }

    console.log(`[搜索微信] 未找到公众号: ${nickname}`);
    return null;
  } catch (error) {
    console.error(`[搜索微信] 请求失败:`, error);
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { dajialaId, fakeid, page = 1, num = 20, limit = 50, onlyNoArticles = true } = body;

    const supabase = getSupabaseClient();

    // 获取大家拉配置（支持 dajiala_rank 或 dajiala_search 类型）
    const { data: source } = await supabase
      .from('api_sources')
      .select('*')
      .in('type', ['dajiala_rank', 'dajiala_search'])
      .eq('is_active', true)
      .limit(1);

    if (!source || source.length === 0) {
      return NextResponse.json({
        success: false,
        message: '大家拉数据源未配置',
      }, { status: 400 });
    }

    const accessToken = source[0].config?.accessToken;
    if (!accessToken) {
      return NextResponse.json({
        success: false,
        message: '大家拉 accessToken 未配置',
      }, { status: 400 });
    }

    // 获取要同步的公众号列表
    let query = supabase
      .from('official_accounts')
      .select('fakeid, nickname, dajiala_id')
      .not('dajiala_id', 'is', null);

    if (dajialaId) {
      query = query.eq('dajiala_id', dajialaId);
    }
    if (fakeid) {
      query = query.eq('fakeid', fakeid);
    }

    // 获取要同步的公众号
    let accountsToSync: Array<{ fakeid: string; nickname: string; dajiala_id: number }>;
    
    // 如果只同步没有文章的公众号，使用子查询过滤
    if (onlyNoArticles) {
      // 获取有文章的 fakeid 列表
      const { data: accountsWithArticles } = await supabase
        .from('articles')
        .select('fakeid')
        .not('fakeid', 'is', null);
      
      const fakeidsWithArticles = new Set(
        (accountsWithArticles || []).map(a => a.fakeid).filter(Boolean)
      );
      
      // 获取所有公众号，然后过滤
      const { data: allAccounts } = await query;
      const filteredAccounts = (allAccounts || []).filter(
        a => !fakeidsWithArticles.has(a.fakeid)
      );
      
      accountsToSync = filteredAccounts.slice(0, limit);
    } else {
      const { data } = await query.limit(limit);
      accountsToSync = data || [];
    }

    if (!accountsToSync || accountsToSync.length === 0) {
      return NextResponse.json({
        success: true,
        message: '没有需要同步的公众号',
        syncedCount: 0,
        articleCount: 0,
        accounts: [],
      });
    }

    let totalSynced = 0;
    let totalArticles = 0;
    const results: Array<{ 
      nickname: string; 
      dajialaId: number; 
      articles: number; 
      matched: number;
      fakeidUpdated?: boolean;
    }> = [];

    // 逐个公众号同步
    for (const account of accountsToSync) {
      try {
        // 检查是否有真正的 fakeid
        let realFakeid = account.fakeid;
        let fakeidUpdated = false;

        if (!isRealFakeid(account.fakeid)) {
          // 没有真正的 fakeid，尝试搜索微信获取
          console.log(`[文章同步] 公众号 ${account.nickname} 没有真正的 fakeid，尝试搜索微信...`);
          
          const foundFakeid = await searchWechatForFakeid(account.nickname, supabase);
          
          if (foundFakeid) {
            // 更新公众号的 fakeid
            const { error: updateError } = await supabase
              .from('official_accounts')
              .update({ fakeid: foundFakeid })
              .eq('dajiala_id', account.dajiala_id);

            if (!updateError) {
              realFakeid = foundFakeid;
              fakeidUpdated = true;
              console.log(`[文章同步] 更新 fakeid: ${account.nickname} -> ${foundFakeid}`);
            }
          } else {
            // 搜索不到，使用当前的 dajiala_xxx 格式 fakeid 存储文章
            // 这样文章数据也能保存下来，等以后有真正的 fakeid 再关联
            console.log(`[文章同步] 无法获取 ${account.nickname} 的真正 fakeid，使用临时 fakeid 存储`);
          }

          // 避免请求过快
          await new Promise(resolve => setTimeout(resolve, 1000));
        }

        // 调用大家拉 API 获取文章列表
        const url = `${DAJIALA_BASE_URL}/fbmain/search/v1/detail_pubList/time?mId=${account.dajiala_id}&top=0&original=0&kw=&tab=0&page=${page}&num=${num}&kw_type=&start_time=&end_time=&is_hot=0&sort_type=0&min_read=0&max_read=200000`;

        const response = await fetch(url, {
          headers: {
            'accept': 'application/json, text/plain, */*',
            'accesstoken': accessToken,
            'content-type': 'application/x-www-form-urlencoded',
            'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          },
        });

        if (!response.ok) {
          console.error(`获取公众号 ${account.nickname} 文章列表失败: ${response.status}`);
          continue;
        }

        const data: DajialaResponse = await response.json();
        const articleList = data.data?.article_list || [];
        
        // 调试日志
        console.log(`[文章同步] ${account.nickname} 返回数据: code=${data.code}, message=${data.message}, article_list长度=${articleList.length}`);
        if (articleList.length > 0) {
          console.log(`[文章同步] 第一个item:`, JSON.stringify(articleList[0]).substring(0, 200));
        }
        if (data.data) {
          console.log(`[文章同步] data.data keys:`, Object.keys(data.data));
        }

        let matchedCount = 0;

        // 处理每篇文章
        for (const item of articleList) {
          for (const article of item.articles || []) {
            totalArticles++;

            const articleId = article.href?.split('/s/')?.[1]?.split('?')?.[0];
            
            if (!articleId) {
              continue;
            }

            // 用链接唯一标识匹配本地文章
            const { data: localArticle } = await supabase
              .from('articles')
              .select('id, title')
              .ilike('link', `%${articleId}%`)
              .limit(1)
              .single();

            if (localArticle) {
              // 更新阅读量和点赞数
              const { error } = await supabase
                .from('articles')
                .update({
                  read_count: article.read || 0,
                  like_count: article.zan || 0,
                  position: article.position,
                })
                .eq('id', localArticle.id);

              if (!error) {
                matchedCount++;
                totalSynced++;
              }
            } else {
              // 本地没有这篇文章，存储到 articles 表
              const { error: insertError } = await supabase
                .from('articles')
                .insert({
                  fakeid: realFakeid,
                  title: article.title,
                  link: article.href,
                  read_count: article.read || 0,
                  like_count: article.zan || 0,
                  position: article.position,
                  appmsgid: articleId, // 使用链接标识作为唯一 ID
                  create_time: new Date().toISOString(),
                });

              if (!insertError) {
                matchedCount++;
                totalSynced++;
              } else {
                // 可能是重复插入，尝试更新
                if (insertError.code === '23505') {
                  const { error: updateError } = await supabase
                    .from('articles')
                    .update({
                      read_count: article.read || 0,
                      like_count: article.zan || 0,
                      position: article.position,
                    })
                    .ilike('link', `%${articleId}%`);

                  if (!updateError) {
                    matchedCount++;
                    totalSynced++;
                  }
                } else {
                  console.error(`[文章同步] 插入文章失败: ${article.title?.substring(0, 20)}`, insertError.message);
                }
              }
            }
          }
        }

        results.push({
          nickname: account.nickname,
          dajialaId: account.dajiala_id,
          articles: articleList.reduce((sum, item) => sum + (item.articles?.length || 0), 0),
          matched: matchedCount,
          fakeidUpdated,
        });

        // 避免请求过快
        await new Promise(resolve => setTimeout(resolve, 500));

      } catch (error) {
        console.error(`同步公众号 ${account.nickname} 失败:`, error);
      }
    }

    // 更新数据源同步时间
    await supabase
      .from('api_sources')
      .update({ last_synced_at: new Date().toISOString() })
      .eq('type', 'dajiala_rank');

    return NextResponse.json({
      success: true,
      message: `同步完成`,
      syncedCount: totalSynced,
      articleCount: totalArticles,
      accounts: results,
    });

  } catch (error) {
    console.error('大家拉文章同步失败:', error);
    return NextResponse.json({
      success: false,
      message: '同步失败',
      error: String(error),
    }, { status: 500 });
  }
}
