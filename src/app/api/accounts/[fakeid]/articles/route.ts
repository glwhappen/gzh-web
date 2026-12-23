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
    createdAt: article.created_at,
  };
}

// GET - 获取文章列表
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ fakeid: string }> }
) {
  try {
    const { fakeid } = await params;
    const { searchParams } = new URL(request.url);
    const forceSync = searchParams.get('forceSync') === 'true';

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

    // 获取本地缓存的文章
    const { data: cachedArticles, error: cachedError } = await client
      .from('articles')
      .select('*')
      .eq('fakeid', fakeid)
      .eq('is_deleted', false)
      .order('create_time', { ascending: false });

    if (cachedError) throw new Error(`查询文章失败: ${cachedError.message}`);

    // 检查是否需要同步
    const lastSyncedAt = officialAccount.last_synced_at ? new Date(officialAccount.last_synced_at) : null;
    const now = new Date();
    const cacheExpired = !lastSyncedAt || (now.getTime() - lastSyncedAt.getTime()) > 24 * 60 * 60 * 1000;
    const hasCache = cachedArticles && cachedArticles.length > 0;
    
    // 如果没有缓存文章，应该在较短时间内尝试同步（5分钟内不重复请求）
    const shortCacheExpired = !lastSyncedAt || (now.getTime() - lastSyncedAt.getTime()) > 5 * 60 * 1000;
    
    // 同步条件：
    // 1. 强制同步
    // 2. 有缓存且缓存过期（24小时）
    // 3. 无缓存且距离上次同步超过5分钟（避免频繁请求）
    const shouldSync = forceSync || 
      (!officialAccount.is_syncing && (
        (hasCache && cacheExpired) || 
        (!hasCache && shortCacheExpired)
      ));

    // 如果正在同步中，直接返回提示
    if (officialAccount.is_syncing) {
      // 如果有缓存，返回缓存
      if (hasCache) {
        return NextResponse.json({
          success: true,
          data: (cachedArticles || []).map(transformArticleFields),
          fromCache: true,
          isSyncing: true,
          message: '正在后台同步新内容...',
        });
      }
      // 没有缓存，返回提示
      return NextResponse.json({
        success: true,
        data: [],
        fromCache: true,
        isSyncing: true,
        message: '正在同步中，请稍后刷新...',
      });
    }

    // 如果有缓存，先返回缓存
    if (hasCache) {
      // 如果需要同步且有账号，后台同步
      if (shouldSync && officialAccount.account_id) {
        // 获取账号信息
        const { data: account } = await client
          .from('accounts')
          .select('*')
          .eq('id', officialAccount.account_id)
          .eq('is_valid', true)
          .single();

        if (account) {
          // 后台异步同步，不阻塞响应
          syncArticlesInBackground(fakeid, account, officialAccount).catch(() => {});
          
          return NextResponse.json({
            success: true,
            data: (cachedArticles || []).map(transformArticleFields),
            fromCache: true,
            isSyncing: true,
            message: '正在后台同步新内容...',
          });
        }
      }

      return NextResponse.json({
        success: true,
        data: (cachedArticles || []).map(transformArticleFields),
        fromCache: true,
        message: lastSyncedAt 
          ? `缓存数据（${Math.floor((now.getTime() - lastSyncedAt.getTime()) / 1000 / 60)}分钟前同步）`
          : '缓存数据',
      });
    }

    // 没有缓存文章，需要尝试同步
    // 如果距离上次同步不到5分钟，返回提示避免频繁请求
    if (!shouldSync && lastSyncedAt) {
      const minutesSinceSync = Math.floor((now.getTime() - lastSyncedAt.getTime()) / 1000 / 60);
      return NextResponse.json({
        success: true,
        data: [],
        fromCache: true,
        message: `暂无文章，${5 - minutesSinceSync}分钟后可重新尝试同步`,
      });
    }

    // 如果没有关联账号
    if (!officialAccount.account_id) {
      // 检查是否有缓存文章
      const { data: cachedArticlesNoAccount } = await client
        .from('articles')
        .select('*')
        .eq('fakeid', fakeid)
        .eq('is_deleted', false)
        .order('create_time', { ascending: false });

      if (cachedArticlesNoAccount && cachedArticlesNoAccount.length > 0) {
        return NextResponse.json({
          success: true,
          data: cachedArticlesNoAccount.map(transformArticleFields),
          fromCache: true,
          noAccount: true,
          message: '该公众号暂未关联微信账号，仅显示缓存文章',
        });
      }

      return NextResponse.json(
        { success: false, error: '该公众号暂未关联微信账号，无法获取文章', noAccount: true },
        { status: 400 }
      );
    }

    const { data: account, error: accountError } = await client
      .from('accounts')
      .select('*')
      .eq('id', officialAccount.account_id)
      .single();

    if (accountError || !account) {
      return NextResponse.json(
        { success: false, error: '关联账号不存在' },
        { status: 404 }
      );
    }

    if (!account.is_valid) {
      return NextResponse.json({
        success: false,
        error: '账号已失效，无法获取文章列表',
        accountInvalid: true,
      }, { status: 401 });
    }

    // 检查是否已经在同步中（使用数据库锁）
    if (officialAccount.is_syncing) {
      return NextResponse.json({
        success: true,
        data: [],
        fromCache: true,
        message: '正在同步中，请稍后刷新...',
        isSyncing: true,
      });
    }

    // 尝试获取数据库锁（使用原子操作）
    // 使用 .select() 获取更新的行，确认是否成功获取锁
    const { error: lockError, data: updatedRows } = await client
      .from('official_accounts')
      .update({ is_syncing: true })
      .eq('fakeid', fakeid)
      .is('is_syncing', false)
      .select('fakeid');  // 只需要返回 fakeid 来确认更新成功

    if (lockError || !updatedRows || updatedRows.length === 0) {
      // 获取锁失败，可能已被其他进程锁定
      console.log(`[首次同步] ${fakeid} 获取锁失败，可能已被其他进程锁定`);
      return NextResponse.json({
        success: true,
        data: [],
        fromCache: true,
        message: '正在同步中，请稍后刷新...',
        isSyncing: true,
      });
    }

    console.log(`[首次同步] ${fakeid} 成功获取锁，开始同步...`);

    // 首次同步只获取第一页（20条），快速返回给用户
    // 后续通过增量同步慢慢补全
    try {
      const syncResult = await fetchArticlesFromWeChat(
        fakeid,
        account.cookie,
        account.token,
        account.fingerprint || '',
        null, // 首次同步
        account.id,
        true  // 只获取第一页，快速响应
      );

      // 保存文章到数据库
      let latestArticleTime: Date | null = null;
      let savedCount = 0;
      let failedCount = 0;
      
      console.log(`[文章同步] 开始保存文章, fakeid=${fakeid}, 文章数=${syncResult.articles.length}`);
      
      for (const article of syncResult.articles) {
        const articleTime = new Date(article.create_time * 1000);
        
        if (!latestArticleTime || articleTime > latestArticleTime) {
          latestArticleTime = articleTime;
        }

        // appmsgid 使用字符串保存（数据库字段是 varchar）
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
          console.error(`[文章保存失败] appmsgid=${appmsgid}, error=`, upsertError);
          failedCount++;
        } else {
          savedCount++;
        }
      }
      
      console.log(`[文章同步] 保存完成, 成功=${savedCount}, 失败=${failedCount}`);

      // 更新公众号同步信息（包括释放锁）
      await client
        .from('official_accounts')
        .update({
          last_synced_at: now.toISOString(),
          last_article_time: latestArticleTime?.toISOString() || null,
          wechat_article_count: syncResult.totalCount,  // 存储微信官方文章总数
          is_syncing: false,  // 释放锁
        })
        .eq('fakeid', fakeid);

      // 更新账号最后使用时间
      await client
        .from('accounts')
        .update({ last_used_at: now.toISOString() })
        .eq('id', account.id);

      // 重新查询文章
      const { data: newArticles } = await client
        .from('articles')
        .select('*')
        .eq('fakeid', fakeid)
        .eq('is_deleted', false)
        .order('create_time', { ascending: false });

      // 提示用户这是预览数据
      const message = syncResult.hasMore 
        ? `首次同步预览 ${syncResult.articles.length} 篇文章，后台正在获取更多（共 ${syncResult.totalCount} 篇）`
        : `首次同步完成，获取 ${syncResult.articles.length} 篇文章`;

      // 如果还有更多文章，触发后台同步继续获取
      if (syncResult.hasMore) {
        console.log(`[首次同步] ${fakeid} 还有更多文章，触发后台同步...`);
        // 后台同步会重新获取锁，不会冲突
        syncArticlesInBackground(fakeid, account, {
          last_article_time: latestArticleTime?.toISOString(),
          is_syncing: false,  // 锁已释放
          synced_article_count: syncResult.articles.length,  // 已同步的文章数
        }).catch((err) => {
          console.error(`[后台同步] ${fakeid} 失败:`, err);
        });
      }

      return NextResponse.json({
        success: true,
        data: (newArticles || []).map(transformArticleFields),
        newCount: syncResult.articles.length,
        totalCount: syncResult.totalCount,
        hasMore: syncResult.hasMore,
        isBackgroundSyncing: syncResult.hasMore,
        message,
      });
    } catch (syncError) {
      // 释放锁
      await client
        .from('official_accounts')
        .update({ is_syncing: false })
        .eq('fakeid', fakeid);

      console.error(`首次同步失败 ${fakeid}:`, syncError);
      
      if (syncError instanceof Error && syncError.message === 'ACCOUNT_INVALID') {
        await client
          .from('accounts')
          .update({ is_valid: false })
          .eq('id', account.id);
        
        return NextResponse.json({
          success: false,
          error: '账号已失效，无法获取文章列表',
          accountInvalid: true,
        }, { status: 401 });
      }

      // 频率控制错误，返回友好提示
      if (syncError instanceof Error && syncError.message === 'FREQ_CONTROL') {
        return NextResponse.json({
          success: false,
          error: '请求太频繁，请稍后重试',
          freqControl: true,
        }, { status: 429 });
      }

      return NextResponse.json({
        success: false,
        data: [],
        message: '同步失败，请稍后重试',
        error: syncError instanceof Error ? syncError.message : '未知错误',
      });
    }
  } catch (error) {
    console.error('获取文章列表失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    );
  }
}
