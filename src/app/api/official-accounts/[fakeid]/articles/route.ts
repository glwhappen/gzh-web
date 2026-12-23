import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { logWechatRequest } from '@/lib/wechat-request-log';

// 微信文章列表接口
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
  publish_page: string; // JSON字符串
}

// 请求间隔时间 (毫秒) - 随机范围，防止风控
const MIN_REQUEST_INTERVAL = 5000; // 最小 5 秒
const MAX_REQUEST_INTERVAL = 30000; // 最大 30 秒

// 获取随机延迟
const getRandomDelay = () => 
  MIN_REQUEST_INTERVAL + Math.random() * (MAX_REQUEST_INTERVAL - MIN_REQUEST_INTERVAL);

// 延迟函数
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// 解析文章列表响应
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
      // 只取第一篇文章
      const article = publishInfo.appmsgex[0];
      articles.push(article);
    }
  }

  return { articles, totalCount };
}

// 拉取特定页码的文章（用于分页按需拉取）
async function fetchArticlesPageFromWeChat(
  fakeid: string,
  cookie: string,
  token: string,
  fingerprint: string,
  page: number,
  pageSize: number,
  accountId?: number
): Promise<{ articles: WeChatArticle[]; totalCount: number; success: boolean; error?: string }> {
  const begin = (page - 1) * pageSize;
  const count = pageSize;

  const url = new URL(WECHAT_ARTICLES_URL);
  url.searchParams.set('sub', 'list');
  url.searchParams.set('search_field', 'null');
  url.searchParams.set('begin', begin.toString());
  url.searchParams.set('count', count.toString());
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

  const requestParams = {
    sub: 'list',
    begin,
    count,
    fakeid,
    type: '101_1',
  };

  const requestStartTime = Date.now();

  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Accept': '*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Cookie': cookie,
        'Referer': 'https://mp.weixin.qq.com/',
        'Origin': 'https://mp.weixin.qq.com',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
        'X-Requested-With': 'XMLHttpRequest',
        'Sec-Ch-Ua': '"Google Chrome";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"macOS"',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP 请求失败: ${response.status}`);
    }

    // 检查响应是否为 JSON
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const textResult = await response.text();
      console.error('[微信文章API] 非 JSON 响应:', textResult.substring(0, 200));
      return { articles: [], totalCount: 0, success: false, error: 'INVALID_RESPONSE' };
    }

    const data: WeChatArticlesResponse = await response.json();
    console.log(`[微信API返回] ret=${data.base_resp?.ret}, err_msg=${data.base_resp?.err_msg}`);

    // 检查 invalid referrer 错误
    const rawData = data as unknown as Record<string, unknown>;
    if (rawData.error === 'invalid referrer') {
      console.error('[微信文章API] invalid referrer 错误');
      return { articles: [], totalCount: 0, success: false, error: 'INVALID_REFERER' };
    }

    // 检查登录状态
    if (data.base_resp.ret === 200003) {
      await logWechatRequest(
        {
          requestType: 'articles',
          accountId,
          fakeid,
          requestUrl: url.toString(),
          requestParams,
        },
        {
          responseStatus: response.status,
          wechatRetCode: data.base_resp.ret,
          wechatErrMsg: data.base_resp.err_msg,
          isSuccess: false,
          durationMs: Date.now() - requestStartTime,
          errorMessage: 'ACCOUNT_INVALID',
        }
      );
      return { articles: [], totalCount: 0, success: false, error: 'ACCOUNT_INVALID' };
    }

    // 频率限制错误码：-31010, 1000 等
    const FREQ_CONTROL_CODES = [-31010, 1000];
    
    if (FREQ_CONTROL_CODES.includes(data.base_resp.ret)) {
      return { articles: [], totalCount: 0, success: false, error: 'FREQ_CONTROL' };
    }

    if (data.base_resp.ret !== 0) {
      await logWechatRequest(
        {
          requestType: 'articles',
          accountId,
          fakeid,
          requestUrl: url.toString(),
          requestParams,
        },
        {
          responseStatus: response.status,
          wechatRetCode: data.base_resp.ret,
          wechatErrMsg: data.base_resp.err_msg,
          isSuccess: false,
          durationMs: Date.now() - requestStartTime,
          errorMessage: data.base_resp.err_msg,
        }
      );
      return { articles: [], totalCount: 0, success: false, error: data.base_resp.err_msg || 'default' };
    }

    const { articles, totalCount } = parseArticlesResponse(data);

    await logWechatRequest(
      {
        requestType: 'articles',
        accountId,
        fakeid,
        requestUrl: url.toString(),
        requestParams,
      },
      {
        responseStatus: response.status,
        wechatRetCode: data.base_resp.ret,
        wechatErrMsg: data.base_resp.err_msg,
        isSuccess: true,
        durationMs: Date.now() - requestStartTime,
        resultCount: articles.length,
      }
    );

    return { articles, totalCount, success: true };
  } catch (error) {
    await logWechatRequest(
      {
        requestType: 'articles',
        accountId,
        fakeid,
        requestUrl: url.toString(),
        requestParams,
      },
      {
        responseStatus: 0,
        wechatRetCode: 0,
        wechatErrMsg: '',
        isSuccess: false,
        durationMs: Date.now() - requestStartTime,
        errorMessage: error instanceof Error ? error.message : '未知错误',
      }
    );
    return { articles: [], totalCount: 0, success: false, error: error instanceof Error ? error.message : '未知错误' };
  }
}

// 从微信API获取文章列表
// 同步策略：
// 1. 增量同步：从 begin=0 开始，获取新文章
// 2. 历史同步：从 syncedArticleCount 位置继续同步历史文章
// 使用 appmsgid 判断文章是否已存在，跳过重复
async function fetchArticlesFromWeChat(
  fakeid: string,
  cookie: string,
  token: string,
  fingerprint: string,
  lastArticleTime: Date | null | undefined,
  accountId?: number,
  firstPageOnly: boolean = false,  // 是否只获取第一页
  checkShouldContinue?: () => Promise<boolean>,  // 检查是否应该继续同步
  syncedArticleCount: number = 0  // 已同步的文章数，用于历史同步
): Promise<{ articles: WeChatArticle[]; totalCount: number; hasMore: boolean; freqControl?: boolean }> {
  const allArticles: WeChatArticle[] = [];
  let totalCount = 0;
  const count = 20; // 每次最多20条
  const MAX_ARTICLES_PER_SYNC = 500;  // 每次同步最多500篇文章，防止无限循环
  const OVERLAP = 20;  // 重叠数量，防止边缘情况漏文章
  let hasMore = true;
  let freqControlRetries = 0;  // 频率控制重试次数
  const MAX_FREQ_CONTROL_RETRIES = 3;  // 最大重试次数
  const FREQ_CONTROL_DELAY = 60000;  // 频率控制等待时间 60秒

  // 计算起始位置：
  // - 如果没有同步过（syncedArticleCount = 0），从0开始
  // - 如果有同步过，从 syncedArticleCount - OVERLAP 开始，往前重叠20篇以防漏
  let begin = syncedArticleCount > 0 ? Math.max(0, syncedArticleCount - OVERLAP) : 0;
  
  // 查询已存在的文章 appmsgid 集合（用于判断是否跳过）
  const supabase = getSupabaseClient();
  const { data: existingArticles } = await supabase
    .from('articles')
    .select('appmsgid')
    .eq('fakeid', fakeid);
  
  const existingAppmsgIds = new Set(existingArticles?.map(a => a.appmsgid) || []);
  console.log(`[同步] ${fakeid} 已存在 ${existingAppmsgIds.size} 篇文章，从 begin=${begin} 开始同步`);

  while (true) {
    const requestStartTime = Date.now();
    const url = new URL(WECHAT_ARTICLES_URL);
    url.searchParams.set('sub', 'list');
    url.searchParams.set('search_field', 'null');
    url.searchParams.set('begin', begin.toString());
    url.searchParams.set('count', count.toString());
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

    const requestParams = {
      sub: 'list',
      begin,
      count,
      fakeid,
      type: '101_1',
    };

    let isSuccess = false;
    let resultCount = 0;
    let wechatRetCode = 0;
    let wechatErrMsg = '';
    let errorMsg = '';
    let responseStatus = 0;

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

      responseStatus = response.status;

      if (!response.ok) {
        throw new Error(`HTTP 请求失败: ${response.status}`);
      }

      const data: WeChatArticlesResponse = await response.json();
      
      // 修正：使用 ?? 避免 0 被当作 falsy 值
      wechatRetCode = data.base_resp?.ret ?? 0;
      wechatErrMsg = data.base_resp?.err_msg ?? '';

      // 检查登录状态
      if (data.base_resp.ret === 200003) {
        // 记录日志
        await logWechatRequest(
          {
            requestType: 'articles',
            accountId,
            fakeid,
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
        throw new Error('ACCOUNT_INVALID');
      }

      if (data.base_resp.ret !== 0) {
        // 频率控制错误 - 等待后重试
        if (data.base_resp.err_msg?.includes('freq control')) {
          await logWechatRequest(
            {
              requestType: 'articles',
              accountId,
              fakeid,
              requestUrl: url.toString(),
              requestParams,
            },
            {
              responseStatus,
              wechatRetCode,
              wechatErrMsg,
              isSuccess: false,
              durationMs: Date.now() - requestStartTime,
              errorMessage: 'FREQ_CONTROL',
            }
          );
          
          freqControlRetries++;
          if (freqControlRetries > MAX_FREQ_CONTROL_RETRIES) {
            console.log(`[同步] ${fakeid} 频率控制重试次数超限，停止同步`);
            return { articles: allArticles, totalCount, hasMore: true, freqControl: true };
          }
          
          // 等待 60 秒后重试
          console.log(`[同步] ${fakeid} 遇到频率控制，等待 ${FREQ_CONTROL_DELAY/1000} 秒后重试 (${freqControlRetries}/${MAX_FREQ_CONTROL_RETRIES})`);
          await new Promise(resolve => setTimeout(resolve, FREQ_CONTROL_DELAY));
          continue;  // 继续下一次循环，不改变 begin 值
        }
        throw new Error(`微信API错误: ${data.base_resp.err_msg}`);
      }

      const { articles, totalCount: total } = parseArticlesResponse(data);
      totalCount = total;
      isSuccess = true;
      resultCount = articles.length;

      // 处理文章，跳过已存在的
      let consecutiveSkipped = 0;  // 连续跳过的数量
      let newInThisPage = 0;  // 本页新增的数量
      
      for (const article of articles) {
        if (existingAppmsgIds.has(article.appmsgid)) {
          // 文章已存在，跳过
          consecutiveSkipped++;
        } else {
          // 新文章
          allArticles.push(article);
          existingAppmsgIds.add(article.appmsgid);  // 添加到集合，防止重复
          consecutiveSkipped = 0;  // 重置连续跳过计数
          newInThisPage++;
        }
      }

      console.log(`[同步] ${fakeid} begin=${begin}: 本页 ${articles.length} 篇，新增 ${newInThisPage} 篇，累计 ${allArticles.length} 篇`);

      // 检查是否应该停止同步
      // 1. 返回文章不足（已到底）
      // 2. 已获取全部文章
      // 3. 达到单次同步上限
      if (articles.length < count) {
        console.log(`[同步] ${fakeid} 返回文章不足 ${articles.length}<${count}，已到底`);
        hasMore = false;
      } else if (begin + articles.length >= totalCount) {
        console.log(`[同步] ${fakeid} 已获取全部文章 ${begin + articles.length}/${totalCount}`);
        hasMore = false;
      } else if (allArticles.length >= MAX_ARTICLES_PER_SYNC) {
        console.log(`[同步] ${fakeid} 达到单次同步上限 ${MAX_ARTICLES_PER_SYNC}，暂停`);
        hasMore = true;  // 还有更多，下次继续
        break;
      } else {
        begin += count;
        hasMore = true;
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'ACCOUNT_INVALID') {
        throw err;
      }
      errorMsg = err instanceof Error ? err.message : '请求失败';
      isSuccess = false;
      hasMore = false;
    }

    // 记录请求日志
    await logWechatRequest(
      {
        requestType: 'articles',
        accountId,
        fakeid,
        requestUrl: url.toString(),
        requestParams,
      },
      {
        responseStatus,
        wechatRetCode,
        wechatErrMsg,
        isSuccess,
        resultCount,
        durationMs: Date.now() - requestStartTime,
        errorMessage: errorMsg || undefined,
      }
    );

    if (!hasMore) break;
    
    // 如果只获取第一页，直接返回
    if (firstPageOnly) {
      console.log(`[首次同步] ${fakeid} 只获取第一页，立即返回`);
      break;
    }

    // 检查是否被外部停止（比如用户手动设置 is_syncing = true 来强制停止）
    const supabase = getSupabaseClient();
    const { data: currentStatus } = await supabase
      .from('official_accounts')
      .select('is_syncing')
      .eq('fakeid', fakeid)
      .single();
    
    if (currentStatus?.is_syncing !== true) {
      // 注意：如果是后台同步，is_syncing 应该是 true
      // 如果不是 true，说明锁已被释放或被外部修改，应该停止
      console.log(`[同步] ${fakeid} 检测到 is_syncing 不为 true，停止同步`);
      break;
    }

    // 随机延迟 (5-30秒)，防止风控
    const delay = getRandomDelay();
    console.log(`[文章同步] 等待 ${(delay / 1000).toFixed(1)} 秒后继续...`);
    await sleep(delay);
  }

  return { articles: allArticles, totalCount, hasMore };
}

// 后台同步文章（不阻塞响应）
async function syncArticlesInBackground(
  fakeid: string,
  account: { id: number; cookie: string; token: string; fingerprint: string | null },
  officialAccount: { last_article_time?: string; is_syncing?: boolean; synced_article_count?: number }
) {
  const client = getSupabaseClient();
  const now = new Date();

  // 使用数据库锁检查是否已经在同步
  if (officialAccount.is_syncing) {
    console.log(`[后台同步] ${fakeid} 已在同步中（数据库锁），跳过`);
    return;
  }

  // 设置数据库锁（使用原子操作）
  // 使用 .select() 获取更新的行，确认是否成功获取锁
  const { error: lockError, data: updatedRows } = await client
    .from('official_accounts')
    .update({ is_syncing: true })
    .eq('fakeid', fakeid)
    .is('is_syncing', false)
    .select('fakeid');  // 只需要返回 fakeid 来确认更新成功

  if (lockError || !updatedRows || updatedRows.length === 0) {
    // 如果更新失败或没有更新任何行，说明已被其他进程锁定
    console.log(`[后台同步] ${fakeid} 获取锁失败，可能已被其他进程锁定`);
    return;
  }

  console.log(`[后台同步] ${fakeid} 成功获取锁，开始同步...`);

  try {
    // 后台同步使用增量同步，只获取新文章
    // 微信 API 返回的文章是从最新到最旧排序的
    // 当遇到的文章时间 <= last_article_time 时，就停止同步
    const lastArticleTime = officialAccount.last_article_time 
      ? new Date(officialAccount.last_article_time) 
      : null;
    
    console.log(`[后台同步] ${fakeid} 开始增量同步，last_article_time=${lastArticleTime?.toISOString() || '无'}，已同步=${officialAccount.synced_article_count || 0}篇...`);
    const syncResult = await fetchArticlesFromWeChat(
      fakeid,
      account.cookie,
      account.token,
      account.fingerprint || '',
      lastArticleTime,  // 使用增量同步
      account.id,
      false,  // 获取所有新文章
      undefined,  // checkShouldContinue
      officialAccount.synced_article_count || 0  // 已同步的文章数
    );
    console.log(`[后台同步] ${fakeid} 获取完成，共 ${syncResult.articles.length} 篇文章，hasMore=${syncResult.hasMore}`);

    // 保存新文章到数据库
    let latestArticleTime: Date | null = null;
    let savedCount = 0;
    let errorCount = 0;
    
    for (const article of syncResult.articles) {
      try {
        const articleTime = new Date(article.create_time * 1000);
        
        if (!latestArticleTime || articleTime > latestArticleTime) {
          latestArticleTime = articleTime;
        }

        // appmsgid 可能是大数字，使用字符串保存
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
          console.error(`[后台同步] ${fakeid} 保存文章失败:`, upsertError, 'appmsgid:', appmsgid);
          errorCount++;
        } else {
          savedCount++;
        }
      } catch (err) {
        console.error(`[后台同步] ${fakeid} 保存文章异常:`, err);
        errorCount++;
      }
    }
    
    console.log(`[后台同步] ${fakeid} 保存完成: 成功 ${savedCount} 篇，失败 ${errorCount} 篇`);

    // 重新计算该公众号所有文章的 article_index
    // 按发布时间升序排列，最早的为 1，最新的为 N
    console.log(`[后台同步] ${fakeid} 重新计算 article_index...`);
    await client.rpc('recalculate_article_index', { p_fakeid: fakeid });
    console.log(`[后台同步] ${fakeid} article_index 计算完成`);

    // 更新公众号同步信息
    // 查询实际的文章数
    const { count: actualArticleCount } = await client
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('fakeid', fakeid);
    
    await client
      .from('official_accounts')
      .update({
        last_synced_at: now.toISOString(),
        last_article_time: latestArticleTime?.toISOString() || officialAccount.last_article_time,
        wechat_article_count: syncResult.totalCount,  // 存储微信官方文章总数
        synced_article_count: actualArticleCount || 0,  // 更新已同步的文章数
        is_syncing: false,  // 释放锁
      })
      .eq('fakeid', fakeid);

    // 更新账号最后使用时间
    await client
      .from('accounts')
      .update({ last_used_at: now.toISOString() })
      .eq('id', account.id);

    // 重新计算 article_index（确保按时间排序正确）
    await client.rpc('recalculate_article_index', { p_fakeid: fakeid });

    console.log(`[后台同步] ${fakeid} 完成，新增 ${syncResult.articles.length} 篇文章`);
  } catch (error) {
    // 释放锁
    await client
      .from('official_accounts')
      .update({ is_syncing: false })
      .eq('fakeid', fakeid);

    if (error instanceof Error && error.message === 'ACCOUNT_INVALID') {
      // 标记账号失效
      await client
        .from('accounts')
        .update({ is_valid: false })
        .eq('id', account.id);
      console.log(`[后台同步] ${fakeid} 账号已失效`);
    } else {
      console.error(`[后台同步] ${fakeid} 失败:`, error);
    }
  }
}

// 将数据库字段名转换为前端期望的 camelCase
function transformArticleFields(article: Record<string, unknown>) {
  return {
    id: article.id,
    appmsgid: article.appmsgid,
    fakeid: article.fakeid,
    title: article.title,
    cover: article.cover,
    link: article.link,
    digest: article.digest,
    authorName: article.author_name,
    createTime: article.create_time,
    updateTime: article.update_time,
    publishType: article.publish_type,
    isDeleted: article.is_deleted,
    readCount: article.read_count,
    likeCount: article.like_count,
    position: article.position,
    articleIndex: article.article_index,
    createdAt: article.created_at,
    hasContent: !!article.content,
  };
}

// 构建统一的分页响应
function buildPaginationResponse(
  articles: Record<string, unknown>[],
  accountInfo: Record<string, unknown>,
  cachedTotal: number,
  wechatTotal: number,
  opts: {
    page?: number;
    before?: string;
    fromCache: boolean;
    newCount?: number;
    noAccount?: boolean;
    message?: string;
    syncError?: string;
    errorDetail?: string;
    isSyncing?: boolean;
  }
) {
  const pageSize = 20;
  const totalPages = Math.ceil(cachedTotal / pageSize) || 0;
  const lastArticle = articles.length > 0 ? articles[articles.length - 1] : null;
  const nextCursor = lastArticle ? (lastArticle.create_time as string) : null;

  return {
    success: true,
    data: articles.map(transformArticleFields),
    account: accountInfo,
    fromCache: opts.fromCache,
    cachedCount: cachedTotal,
    newCount: opts.newCount || 0,
    ...(opts.noAccount && { noAccount: true }),
    ...(opts.message && { message: opts.message }),
    ...(opts.syncError && { syncError: opts.syncError, errorDetail: opts.errorDetail }),
    ...(opts.isSyncing && { isSyncing: true }),
    pagination: {
      page: opts.page || null,
      pageSize,
      total: cachedTotal,
      totalPages,
      wechatTotal,
      nextCursor,
    },
  };
}

// 查询文章：支持 page（offset）和 before（游标）两种模式
async function queryArticles(
  client: ReturnType<typeof getSupabaseClient>,
  fakeid: string,
  opts: { page?: number; before?: string }
) {
  const pageSize = 20;
  let query = client
    .from('articles')
    .select('*')
    .eq('fakeid', fakeid)
    .eq('is_deleted', false)
    .order('create_time', { ascending: false, nullsFirst: false })
    .order('id', { ascending: false });

  if (opts.before) {
    query = query.lt('create_time', opts.before).limit(pageSize);
  } else {
    const page = opts.page || 1;
    query = query.range((page - 1) * pageSize, page * pageSize - 1);
  }

  return query;
}

// GET - 获取文章列表
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ fakeid: string }> }
) {
  const pageSize = 20;

  try {
    const { fakeid } = await params;
    const { searchParams } = new URL(request.url);
    const syncPage = searchParams.get('syncPage') === 'true';
    const loadMore = searchParams.get('loadMore') === 'true';
    // URL query 里 "+" 会被解码成空格，还原回来以保留时区偏移（如 +08:00）
    const beforeRaw = searchParams.get('before');
    const before = beforeRaw ? beforeRaw.replace(' ', '+') : undefined;
    const page = before ? undefined : parseInt(searchParams.get('page') || '1', 10);

    const client = getSupabaseClient();

    // 获取公众号信息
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

    // 如果公众号没有关联账号，尝试使用默认账号
    let effectiveAccountId = officialAccount.account_id;
    if (!effectiveAccountId) {
      const { data: defaultAccount } = await client
        .from('accounts')
        .select('id')
        .eq('is_default', true)
        .eq('is_valid', true)
        .single();

      if (defaultAccount) {
        effectiveAccountId = defaultAccount.id;
        await client
          .from('official_accounts')
          .update({ account_id: defaultAccount.id })
          .eq('fakeid', fakeid);
      }
    }

    const accountInfo = {
      nickname: officialAccount.nickname,
      roundHeadImg: officialAccount.round_head_img,
      signature: officialAccount.signature,
      wechatArticleCount: officialAccount.wechat_article_count,
      articleCount: officialAccount.article_count,
      contentCount: officialAccount.content_count,
    };

    const wechatTotal = officialAccount.wechat_article_count || 0;

    // 只计数，避免 PostgREST 处理文章正文等大字段。
    const { count: cachedTotal } = await client
      .from('articles')
      .select('id', { count: 'exact', head: true })
      .eq('fakeid', fakeid)
      .eq('is_deleted', false);

    const cachedCount = cachedTotal || 0;

    // 查询本地缓存的文章
    const { data: cachedArticles } = await queryArticles(client, fakeid, { page, before });
    const hasCache = cachedArticles && cachedArticles.length > 0;

    // ========== 智能同步决策 ==========
    // 1. loadMore=true → 用 synced_article_count 算微信偏移，拉下一批
    // 2. syncPage=true（内部参数，前端按钮用）→ 强制同步当前页
    // 3. 该公众号 0 篇缓存 + 请求第 1 页 → 首次访问，自动拉第 1 页
    // 4. 第 1 页 + 上次同步超过 6 小时 → 返回缓存，后台静默刷新
    // 5. 其他情况 → 只返回缓存
    const isFirstVisit = cachedCount === 0 && (page === 1 || !page);
    const lastSyncedAt = officialAccount.last_synced_at ? new Date(officialAccount.last_synced_at) : null;
    const STALE_THRESHOLD = 6 * 60 * 60 * 1000; // 6 小时
    const isStale = !lastSyncedAt || (Date.now() - lastSyncedAt.getTime() > STALE_THRESHOLD);
    const isPage1 = (page === 1 || !page) && !before;

    const shouldSync = syncPage || loadMore || isFirstVisit;
    const shouldBackgroundRefresh = !shouldSync && isPage1 && isStale && hasCache;

    // 不需要立即同步 → 返回缓存
    if (!shouldSync) {
      let refreshing = false;
      // 第 1 页数据过期：先返回缓存，后台静默刷新（不阻塞响应）
      if (shouldBackgroundRefresh && effectiveAccountId) {
        const { data: account } = await client
          .from('accounts')
          .select('*')
          .eq('id', effectiveAccountId)
          .eq('is_valid', true)
          .single();

        if (account) {
          refreshing = true;
          console.log(`[静默刷新] ${fakeid} 数据已过期 ${lastSyncedAt?.toISOString()}，后台刷新第 1 页`);
          syncArticlesInBackground(fakeid, account, officialAccount).catch(err =>
            console.error(`[静默刷新] ${fakeid} 失败:`, err)
          );
        }
      }

      return NextResponse.json(
        buildPaginationResponse(cachedArticles || [], accountInfo, cachedCount, wechatTotal, {
          page, before, fromCache: true,
          isSyncing: refreshing || undefined,
        })
      );
    }

    // ========== 需要同步（首次访问 或 syncPage=true）==========
    if (!effectiveAccountId) {
      const isDajiala = fakeid.startsWith('dajiala_');
      return NextResponse.json(
        buildPaginationResponse(cachedArticles || [], accountInfo, cachedCount, wechatTotal, {
          page, before, fromCache: true, noAccount: true,
          message: isDajiala
            ? '该公众号来自第三方数据源，暂不支持同步微信文章'
            : '该公众号未关联微信账号，无法同步文章',
        })
      );
    }

    const { data: account } = await client
      .from('accounts')
      .select('*')
      .eq('id', effectiveAccountId)
      .eq('is_valid', true)
      .single();

    if (!account) {
      return NextResponse.json(
        buildPaginationResponse(cachedArticles || [], accountInfo, cachedCount, wechatTotal, {
          page, before, fromCache: true, noAccount: true,
          message: '旧微信后台账号已失效，保留已入库文章',
        })
      );
    }

    // loadMore: 用 synced_article_count 计算下一个微信页码
    // syncPage: 用前端传的 page 参数
    // 首次访问: page 1
    const syncedCount = officialAccount.synced_article_count || 0;
    const syncPageNum = loadMore
      ? Math.floor(syncedCount / pageSize) + 1
      : (page || 1);
    const syncReason = loadMore ? '加载更多' : isFirstVisit ? '首次访问' : '强制同步';
    console.log(`[同步文章] ${fakeid} 微信页码: ${syncPageNum} (synced=${syncedCount}), ${syncReason}`);

    const result = await fetchArticlesPageFromWeChat(
      fakeid, account.cookie, account.token, account.fingerprint || '',
      syncPageNum, pageSize, account.id
    );

    if (!result.success) {
      const errorMessages: Record<string, string> = {
        INVALID_REFERER: '微信接口校验失败，请联系管理员修复',
        INVALID_RESPONSE: '微信接口返回异常，请联系管理员修复',
        ACCOUNT_INVALID: '微信账号已失效，请联系管理员更新',
        FREQ_CONTROL: '请求频率过高，请稍后再试',
      };
      return NextResponse.json({
        success: false,
        data: [],
        account: accountInfo,
        pagination: { page, pageSize, total: cachedCount, totalPages: Math.ceil(cachedCount / pageSize), wechatTotal, nextCursor: null },
        syncError: result.error || 'WECHAT_ERROR',
        message: errorMessages[result.error || ''] || '请求微信失败，请稍后重试',
        errorDetail: result.error || '请求微信失败',
      });
    }

    // 保存文章到数据库
    let newCount = 0;
    if (result.articles && result.articles.length > 0) {
      for (const article of result.articles) {
        const { error: insertError } = await client
          .from('articles')
          .upsert({
            appmsgid: article.appmsgid.toString(),
            fakeid,
            title: article.title,
            cover: article.cover,
            link: article.link,
            digest: article.digest,
            author_name: article.author_name,
            create_time: new Date(article.create_time * 1000).toISOString(),
            is_deleted: false,
          }, { onConflict: 'appmsgid' });
        if (!insertError) newCount++;
      }

      const newSyncedCount = Math.max(officialAccount.synced_article_count || 0, syncPageNum * pageSize);
      await client
        .from('official_accounts')
        .update({
          wechat_article_count: result.totalCount,
          synced_article_count: newSyncedCount,
          last_synced_at: new Date().toISOString(),
        })
        .eq('fakeid', fakeid);
    }

    await client.rpc('recalculate_article_index', { p_fakeid: fakeid });

    const { count: updatedCachedTotal } = await client
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('fakeid', fakeid)
      .eq('is_deleted', false);

    // loadMore 后返回新加载的那一页数据
    const updatedCount = updatedCachedTotal || cachedCount;
    const returnPage = loadMore ? Math.ceil(updatedCount / pageSize) : page;
    const { data: freshArticles } = await queryArticles(client, fakeid, { page: returnPage, before });

    return NextResponse.json(
      buildPaginationResponse(freshArticles || [], accountInfo, updatedCount, result.totalCount, {
        page: returnPage, before, fromCache: false, newCount,
      })
    );

  } catch (error) {
    console.error('获取文章列表失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '服务器错误' },
      { status: 500 }
    );
  }
}
