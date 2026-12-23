import { NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { logWechatRequest } from '@/lib/wechat-request-log';

const WECHAT_ARTICLES_URL = 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish';
const PAGE_SIZE = 20;

interface WeChatArticle {
  aid: string;
  title: string;
  cover: string;
  link: string;
  digest: string;
  update_time: number;
  create_time: number;
  appmsgid: number;
  itemidx?: number;
  author_name?: string;
  is_deleted?: boolean;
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
  publish_page: string;
}

function safeParseJson<T>(value: string, fieldName: string): T {
  try {
    return JSON.parse(value) as T;
  } catch (error) {
    throw new Error(
      `${fieldName} 解析失败: ${error instanceof Error ? error.message : '未知错误'}`
    );
  }
}

function parseArticlesResponse(response: WeChatArticlesResponse): {
  articles: WeChatArticle[];
  totalCount: number;
} {
  const publishPage = safeParseJson<{
    total_count?: number;
    publish_list?: Array<{ publish_info: string }>;
  }>(response.publish_page, 'publish_page');
  const articles: WeChatArticle[] = [];

  for (const item of publishPage.publish_list || []) {
    let publishInfo: WeChatPublishInfo;
    try {
      publishInfo = safeParseJson<WeChatPublishInfo>(item.publish_info, 'publish_info');
    } catch (error) {
      console.warn('[定时同步] 跳过损坏的 publish_info:', error);
      continue;
    }

    if (publishInfo.appmsgex && publishInfo.appmsgex.length > 0) {
      articles.push(publishInfo.appmsgex[0]);
    }
  }

  return {
    articles,
    totalCount: publishPage.total_count || 0,
  };
}

export async function GET() {
  const supabase = getSupabaseClient();
  let lockedFakeid: string | null = null;

  try {
    const { data: accounts, error: accountsError } = await supabase
      .from('accounts')
      .select('*')
      .eq('is_valid', true)
      .order('last_used_at', { ascending: true, nullsFirst: true })
      .limit(1);

    if (accountsError || !accounts || accounts.length === 0) {
      return NextResponse.json({
        success: false,
        error: '没有可用的有效账号',
      });
    }

    const account = accounts[0];

    const { data: candidates, error: candidatesError } = await supabase
      .rpc('get_official_accounts_with_count', {
        p_page: 1,
        p_page_size: 50,
        p_sort_by: 'lastSyncedAt',
        p_sort_order: 'asc',
      });

    if (candidatesError) {
      return NextResponse.json({
        success: false,
        error: candidatesError.message,
      });
    }

    const officialAccount = (candidates || []).find((item: any) => {
      const articleCount = item.article_count || 0;
      const wechatCount = item.wechat_article_count;

      return articleCount === 0
        && wechatCount !== 0
        && item.is_syncing !== true
        && !String(item.fakeid || '').startsWith('dajiala_');
    });

    if (!officialAccount) {
      return NextResponse.json({
        success: true,
        skipped: true,
        message: '没有需要同步第一页的无文章公众号',
      });
    }

    const { data: lockedRows, error: lockError } = await supabase
      .from('official_accounts')
      .update({
        is_syncing: true,
        account_id: officialAccount.account_id || account.id,
      })
      .eq('fakeid', officialAccount.fakeid)
      .is('is_syncing', false)
      .select('fakeid,nickname');

    if (lockError || !lockedRows || lockedRows.length === 0) {
      return NextResponse.json({
        success: true,
        skipped: true,
        message: '候选公众号正在同步中，本轮跳过',
      });
    }

    lockedFakeid = officialAccount.fakeid;

    await supabase
      .from('accounts')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', account.id);

    const requestStartTime = Date.now();
    const url = new URL(WECHAT_ARTICLES_URL);
    url.searchParams.set('sub', 'list');
    url.searchParams.set('search_field', 'null');
    url.searchParams.set('begin', '0');
    url.searchParams.set('count', String(PAGE_SIZE));
    url.searchParams.set('query', '');
    url.searchParams.set('fakeid', officialAccount.fakeid);
    url.searchParams.set('type', '101_1');
    url.searchParams.set('free_publish_type', '1');
    url.searchParams.set('sub_action', 'list_ex');
    url.searchParams.set('fingerprint', account.fingerprint || '');
    url.searchParams.set('token', account.token);
    url.searchParams.set('lang', 'zh_CN');
    url.searchParams.set('f', 'json');
    url.searchParams.set('ajax', '1');

    const requestParams = { begin: 0, count: PAGE_SIZE, fakeid: officialAccount.fakeid };
    let responseStatus = 0;
    let wechatRetCode = 0;
    let wechatErrMsg = '';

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

    if (wechatRetCode === 200003) {
      await supabase
        .from('accounts')
        .update({ is_valid: false })
        .eq('id', account.id);

      await logWechatRequest(
        {
          requestType: 'articles',
          accountId: account.id,
          fakeid: officialAccount.fakeid,
          requestUrl: url.toString(),
          requestParams,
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

      throw new Error('Cookie已失效，请更新账号配置');
    }

    if (wechatRetCode !== 0) {
      await logWechatRequest(
        {
          requestType: 'articles',
          accountId: account.id,
          fakeid: officialAccount.fakeid,
          requestUrl: url.toString(),
          requestParams,
        },
        {
          responseStatus,
          wechatRetCode,
          wechatErrMsg,
          isSuccess: false,
          durationMs: Date.now() - requestStartTime,
          errorMessage: wechatErrMsg || `RET_${wechatRetCode}`,
        }
      );

      throw new Error(`微信API错误: ${wechatErrMsg || wechatRetCode}`);
    }

    const { articles, totalCount } = parseArticlesResponse(data);
    let latestArticleTime: Date | null = null;
    let savedCount = 0;

    for (const article of articles) {
      if (!article.appmsgid) continue;

      const articleTime = article.create_time
        ? new Date(article.create_time * 1000)
        : null;

      if (articleTime && (!latestArticleTime || articleTime > latestArticleTime)) {
        latestArticleTime = articleTime;
      }

      const { error: upsertError } = await supabase
        .from('articles')
        .upsert({
          appmsgid: String(article.appmsgid),
          fakeid: officialAccount.fakeid,
          title: article.title,
          cover: article.cover,
          link: article.link,
          digest: article.digest,
          author_name: article.author_name || null,
          create_time: articleTime?.toISOString() || null,
          update_time: article.update_time ? new Date(article.update_time * 1000).toISOString() : null,
          publish_type: 1,
          is_deleted: article.is_deleted || false,
        }, { onConflict: 'appmsgid' });

      if (!upsertError) savedCount++;
    }

    const { count: actualArticleCount } = await supabase
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('fakeid', officialAccount.fakeid);

    await supabase
      .from('official_accounts')
      .update({
        last_synced_at: new Date().toISOString(),
        last_article_time: latestArticleTime?.toISOString() || officialAccount.last_article_time || null,
        wechat_article_count: totalCount,
        synced_article_count: actualArticleCount || 0,
        is_syncing: false,
        account_id: account.id,
      })
      .eq('fakeid', officialAccount.fakeid);

    lockedFakeid = null;

    await logWechatRequest(
      {
        requestType: 'articles',
        accountId: account.id,
        fakeid: officialAccount.fakeid,
        requestUrl: url.toString(),
        requestParams,
      },
      {
        responseStatus,
        wechatRetCode,
        wechatErrMsg,
        isSuccess: true,
        resultCount: articles.length,
        durationMs: Date.now() - requestStartTime,
      }
    );

    return NextResponse.json({
      success: true,
      data: {
        accountName: account.name,
        officialAccountName: officialAccount.nickname,
        fakeid: officialAccount.fakeid,
        articlesFound: articles.length,
        articlesSaved: savedCount,
        totalArticles: totalCount,
        syncedArticleCount: actualArticleCount || 0,
      },
    });
  } catch (error) {
    if (lockedFakeid) {
      await supabase
        .from('official_accounts')
        .update({ is_syncing: false })
        .eq('fakeid', lockedFakeid);
    }

    console.error('定时同步失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '未知错误',
    });
  }
}
