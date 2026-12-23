import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { logWechatRequest } from '@/lib/wechat-request-log';

const WECHAT_ARTICLES_URL = 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish';

interface WeChatArticle {
  aid: string;
  title: string;
  cover: string;
  link: string;
  digest: string;
  update_time: number;
  appmsgid: number;
  itemidx: number;
  author_name: string;
  create_time: number;
  is_deleted: boolean;
}

interface WeChatPublishInfo {
  type: number;
  msgid: number;
  appmsgex: WeChatArticle[];
}

interface WeChatArticlesResponse {
  base_resp: {
    ret: number;
    err_msg: string;
  };
  is_admin: boolean;
  publish_page: string;
}

function parseArticlesResponse(response: WeChatArticlesResponse): {
  articles: WeChatArticle[];
  totalCount: number;
} {
  const publishPage = JSON.parse(response.publish_page);
  const articles: WeChatArticle[] = [];
  let totalCount = 0;

  totalCount = publishPage.total_count || 0;

  for (const item of publishPage.publish_list || []) {
    const publishInfo: WeChatPublishInfo = JSON.parse(item.publish_info);
    
    if (publishInfo.appmsgex && publishInfo.appmsgex.length > 0) {
      const article = publishInfo.appmsgex[0];
      articles.push(article);
    }
  }

  return { articles, totalCount };
}

/**
 * POST /api/accounts/[fakeid]/sync-first-page - 同步第一页文章
 * 
 * 直接请求微信公众号文章列表的第一页（最新的20篇），保存到数据库
 * 适用于监听功能和手动刷新
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ fakeid: string }> }
) {
  try {
    const { fakeid } = await params;
    const client = getSupabaseClient();
    const now = new Date();

    console.log(`[同步第一页] ${fakeid} 开始同步...`);

    const { data: officialAccount, error: oaError } = await client
      .from('official_accounts')
      .select('*')
      .eq('fakeid', fakeid)
      .single();

    if (oaError || !officialAccount) {
      return NextResponse.json(
        { success: false, error: '公众号不存在' },
        { status: 404 }
      );
    }

    if (!officialAccount.account_id) {
      return NextResponse.json(
        { success: false, error: '公众号未关联账号' },
        { status: 400 }
      );
    }

    const { data: account, error: accError } = await client
      .from('accounts')
      .select('*')
      .eq('id', officialAccount.account_id)
      .eq('is_valid', true)
      .single();

    if (accError || !account) {
      return NextResponse.json(
        { success: false, error: '账号不存在或已失效' },
        { status: 400 }
      );
    }

    const url = new URL(WECHAT_ARTICLES_URL);
    url.searchParams.set('sub', 'list');
    url.searchParams.set('search_field', 'null');
    url.searchParams.set('begin', '0');
    url.searchParams.set('count', '20');
    url.searchParams.set('query', '');
    url.searchParams.set('fakeid', fakeid);
    url.searchParams.set('type', '101_1');
    url.searchParams.set('free_publish_type', '1');
    url.searchParams.set('sub_action', 'list_ex');
    url.searchParams.set('fingerprint', account.fingerprint || '');
    url.searchParams.set('token', account.token);
    url.searchParams.set('lang', 'zh_CN');
    url.searchParams.set('f', 'json');
    url.searchParams.set('ajax', '1');

    const requestStartTime = Date.now();
    let responseStatus = 0;
    let wechatRetCode = 0;
    let wechatErrMsg = '';
    let isSuccess = false;
    let resultCount = 0;
    let errorMsg = '';

    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          'Accept': '*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          'Cookie': account.cookie,
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
          'X-Requested-With': 'XMLHttpRequest',
        },
      });

      responseStatus = response.status;

      if (!response.ok) {
        throw new Error(`HTTP 请求失败: ${response.status}`);
      }

      const data: WeChatArticlesResponse = await response.json();
      
      wechatRetCode = data.base_resp?.ret ?? 0;
      wechatErrMsg = data.base_resp?.err_msg ?? '';

      if (data.base_resp.ret === 200003) {
        await logWechatRequest(
          {
            requestType: 'articles',
            accountId: account.id,
            fakeid,
            requestUrl: url.toString(),
            requestParams: { begin: 0, count: 20, fakeid },
          },
          {
            responseStatus,
            wechatRetCode,
            wechatErrMsg,
            isSuccess: false,
            durationMs: Date.now() - requestStartTime,
            errorMessage: 'ACCOUNT_INVALID',
          }
        );

        await client
          .from('accounts')
          .update({ is_valid: false })
          .eq('id', account.id);

        return NextResponse.json(
          { success: false, error: '账号已失效' },
          { status: 401 }
        );
      }

      if (data.base_resp.ret !== 0) {
        throw new Error(`微信API错误: ${data.base_resp.err_msg}`);
      }

      const { articles, totalCount } = parseArticlesResponse(data);
      isSuccess = true;
      resultCount = articles.length;

      console.log(`[同步第一页] ${fakeid} 获取到 ${articles.length} 篇文章`);

      let latestArticleTime: Date | null = null;
      let savedCount = 0;
      let errorCount = 0;

      for (const article of articles) {
        try {
          const articleTime = new Date(article.create_time * 1000);
          
          if (!latestArticleTime || articleTime > latestArticleTime) {
            latestArticleTime = articleTime;
          }

          const appmsgid = String(article.appmsgid);
          
          const { error: upsertError } = await client
            .from('articles')
            .upsert({
              appmsgid: appmsgid,
              fakeid: fakeid,
              title: article.title,
              cover: article.cover,
              link: article.link,
              digest: article.digest,
              author_name: article.author_name,
              create_time: articleTime.toISOString(),
              update_time: new Date(article.update_time * 1000).toISOString(),
              publish_type: 1,
              is_deleted: article.is_deleted || false,
            }, { onConflict: 'appmsgid' });
          
          if (upsertError) {
            console.error(`[同步第一页] ${fakeid} 保存文章失败:`, upsertError);
            errorCount++;
          } else {
            savedCount++;
          }
        } catch (err) {
          console.error(`[同步第一页] ${fakeid} 保存文章异常:`, err);
          errorCount++;
        }
      }

      const { count: actualArticleCount } = await client
        .from('articles')
        .select('*', { count: 'exact', head: true })
        .eq('fakeid', fakeid);
      
      await client
        .from('official_accounts')
        .update({
          last_synced_at: now.toISOString(),
          last_article_time: latestArticleTime?.toISOString() || officialAccount.last_article_time,
          wechat_article_count: totalCount,
          synced_article_count: actualArticleCount || 0,
        })
        .eq('fakeid', fakeid);

      await client
        .from('accounts')
        .update({ last_used_at: now.toISOString() })
        .eq('id', account.id);

      console.log(`[同步第一页] ${fakeid} 完成，保存 ${savedCount} 篇，失败 ${errorCount} 篇`);

      await logWechatRequest(
        {
          requestType: 'articles',
          accountId: account.id,
          fakeid,
          requestUrl: url.toString(),
          requestParams: { begin: 0, count: 20, fakeid },
        },
        {
          responseStatus,
          wechatRetCode,
          wechatErrMsg,
          isSuccess: true,
          resultCount,
          durationMs: Date.now() - requestStartTime,
        }
      );

      return NextResponse.json({
        success: true,
        data: {
          fakeid,
          nickname: officialAccount.nickname,
          articlesFetched: articles.length,
          articlesSaved: savedCount,
          articlesError: errorCount,
          totalArticles: totalCount,
          latestArticleTime: latestArticleTime?.toISOString(),
        },
      });
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : '请求失败';
      isSuccess = false;

      await logWechatRequest(
        {
          requestType: 'articles',
          accountId: account.id,
          fakeid,
          requestUrl: url.toString(),
          requestParams: { begin: 0, count: 20, fakeid },
        },
        {
          responseStatus,
          wechatRetCode,
          wechatErrMsg,
          isSuccess: false,
          durationMs: Date.now() - requestStartTime,
          errorMessage: errorMsg,
        }
      );

      throw err;
    }
  } catch (error) {
    console.error('[同步第一页] 失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '同步失败' },
      { status: 500 }
    );
  }
}
