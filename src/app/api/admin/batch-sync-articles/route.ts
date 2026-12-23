import { NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

const BASE_DELAY = 3000; // 基础延迟 3 秒
const FREQ_CONTROL_DELAY = 60000; // 频率控制延迟 60 秒

export async function GET() {
  const client = getSupabaseClient();
  
  try {
    // 通过 RPC 获取所有公众号及其文章数
    const { data: accounts, error } = await client
      .rpc('get_official_accounts_with_count', { 
        p_page: 1, 
        p_page_size: 5000,
        p_sort_by: 'lastSyncedAt',
        p_sort_order: 'asc'
      });
    
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
    
    // 分类统计
    const total = accounts?.length || 0;
    const hasWechatCount = accounts?.filter((a: any) => a.wechat_article_count != null) || [];
    const noWechatCount = accounts?.filter((a: any) => a.wechat_article_count == null) || [];
    
    // 需要同步的：article_count < 20 且 (wechat_article_count > 20 或 wechat_article_count 为 null)
    const needSync = accounts?.filter((a: any) => {
      const articleCount = a.article_count || 0;
      const wechatCount = a.wechat_article_count;
      
      // 已经有足够文章，跳过
      if (articleCount >= 20) return false;
      
      // 官方显示没有文章，跳过
      if (wechatCount === 0) return false;
      
      // 有文章且需要同步，或者不知道有多少文章
      return true;
    }).length || 0;
    
    // 可以跳过的（wechatArticleCount == 0）
    const canSkip = accounts?.filter((a: any) => a.wechat_article_count === 0).length || 0;
    
    // 已经有足够文章的
    const hasEnough = accounts?.filter((a: any) => (a.article_count || 0) >= 20).length || 0;
    
    return NextResponse.json({
      success: true,
      total,
      needSync,
      canSkip,  // 官方显示没文章，可以跳过
      hasEnough, // 已有足够文章
      hasWechatCount: hasWechatCount.length, // 有官方文章数
      noWechatCount: noWechatCount.length,   // 没有官方文章数
      progress: `${((hasEnough / (total || 1)) * 100).toFixed(1)}%`,
      message: `还需同步 ${needSync} 个，${canSkip} 个可跳过，${hasEnough} 个已完成`
    });
  } catch (error) {
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const client = getSupabaseClient();
  const body = await request.json().catch(() => ({}));
  const limit = body.limit || 50; // 每次处理数量
  const minArticles = body.minArticles || 20; // 最少文章数
  
  const logs: string[] = [];
  const log = (msg: string) => {
    const formatted = `[${new Date().toISOString().split('T')[1].slice(0, 8)}] ${msg}`;
    logs.push(formatted);
    console.log(formatted);
  };
  
  try {
    // 通过 RPC 获取文章数少于 20 的公众号
    const { data: allAccounts, error: rpcError } = await client
      .rpc('get_official_accounts_with_count', { 
        p_page: 1, 
        p_page_size: 5000,
        p_sort_by: 'lastSyncedAt',
        p_sort_order: 'asc'
      });
    
    if (rpcError) {
      return NextResponse.json({ success: false, error: rpcError.message, logs }, { status: 500 });
    }
    
    // 过滤需要同步的公众号
    // 1. article_count < minArticles
    // 2. wechat_article_count != 0（跳过没有文章的）
    // 3. 按 wechat_article_count 降序（优先同步文章多的）
    const needsSync = (allAccounts || [])
      .filter((a: any) => {
        const articleCount = a.article_count || 0;
        const wechatCount = a.wechat_article_count;
        
        // 已有足够文章，跳过
        if (articleCount >= minArticles) return false;
        
        // 官方显示没有文章，跳过
        if (wechatCount === 0) return false;
        
        return true;
      })
      .sort((a: any, b: any) => {
        // 优先同步有官方文章数且多的
        const aCount = a.wechat_article_count || 0;
        const bCount = b.wechat_article_count || 0;
        return bCount - aCount;
      })
      .slice(0, limit);
    
    if (needsSync.length === 0) {
      // 检查是否还有没有 wechatArticleCount 的公众号
      const noWechatCount = (allAccounts || []).filter((a: any) => 
        a.wechat_article_count == null && (a.article_count || 0) < minArticles
      );
      
      return NextResponse.json({ 
        success: true, 
        message: noWechatCount.length > 0 
          ? `已完成有官方数据的公众号，还有 ${noWechatCount.length} 个需要先获取文章总数`
          : '所有公众号都已有足够文章',
        processed: 0,
        noWechatCount: noWechatCount.length,
        logs
      });
    }
    
    log(`开始同步 ${needsSync.length} 个公众号...`);
    
    let successCount = 0;
    let failCount = 0;
    let totalArticles = 0;
    
    // 获取账号信息
    const { data: accountConfig } = await client
      .from('accounts')
      .select('*')
      .eq('is_valid', true)
      .order('last_used_at', { ascending: false })
      .limit(1)
      .single();
    
    if (!accountConfig) {
      return NextResponse.json({ 
        success: false, 
        error: '没有可用的微信账号',
        logs 
      }, { status: 400 });
    }
    
    // 逐个同步
    for (const account of needsSync) {
      try {
        const wechatCount = account.wechat_article_count || '?';
        const existingCount = account.article_count || 0;
        log(`同步 ${account.nickname} (官方${wechatCount}篇, 已有${existingCount}篇)...`);
        
        // 调用微信 API 获取文章（增量同步）
        const articles = await fetchArticles(
          account.fakeid, 
          accountConfig, 
          log, 
          existingCount,  // 已有文章数
          minArticles     // 目标文章数
        );
        
        if (articles.length > 0) {
          // 保存文章
          const saved = await saveArticles(client, account.fakeid, articles, log);
          totalArticles += saved;
          successCount++;
          log(`✓ ${account.nickname}: 获取 ${articles.length} 篇，保存 ${saved} 篇`);
        } else {
          log(`- ${account.nickname}: 没有文章`);
          successCount++;
        }
        
        // 延迟
        await sleep(BASE_DELAY + Math.random() * 2000);
        
      } catch (err) {
        failCount++;
        const errMsg = err instanceof Error ? err.message : String(err);
        log(`✗ ${account.nickname}: ${errMsg}`);
        
        // 如果是频率控制，等待更长时间
        if (errMsg.includes('freq') || errMsg.includes('FREQ')) {
          log('遇到频率控制，等待 60 秒...');
          await sleep(FREQ_CONTROL_DELAY);
        }
      }
    }
    
    // 获取最新统计
    const { data: stats } = await client
      .rpc('get_official_accounts_with_count', { 
        p_page: 1, 
        p_page_size: 5000,
        p_sort_by: 'lastSyncedAt',
        p_sort_order: 'asc'
      });
    
    const totalSynced = stats?.reduce((sum: number, a: any) => sum + (a.article_count || 0), 0) || 0;
    
    return NextResponse.json({
      success: true,
      processed: needsSync.length,
      successCount,
      failCount,
      totalArticles,
      totalSynced,
      logs
    });
    
  } catch (error) {
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error',
      logs
    }, { status: 500 });
  }
}

async function fetchArticles(fakeid: string, account: any, log: (msg: string) => void, existingCount: number = 0, targetCount: number = 20) {
  const allArticles: any[] = [];
  let begin = existingCount; // 直接从已有文章数开始，获取新文章
  let consecutiveEmpty = 0;
  const maxRequests = Math.ceil((targetCount - existingCount) / 20) + 1; // 根据需要获取的数量计算请求次数
  
  log(`增量同步: 已有 ${existingCount} 篇，目标 ${targetCount} 篇，从第 ${begin} 篇开始`);
  
  for (let i = 0; i < maxRequests; i++) {
    const url = 'https://mp.weixin.qq.com/cgi-bin/appmsg';
    const params = new URLSearchParams({
      action: 'list_ex',
      type: '9',
      query: '',
      sub: 'list_ex',
      begin: String(begin),
      count: '20',
      fakeid: fakeid,
      token: account.token,
      lang: 'zh_CN',
      f: 'json',
      ajax: '1'
    });
    
    const response = await fetch(`${url}?${params}`, {
      headers: {
        'Cookie': account.cookie,
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'Referer': 'https://mp.weixin.qq.com/'
      }
    });
    
    const data = await response.json();
    
    if (data.base_resp?.ret === 200003) {
      throw new Error('账号 Cookie 已失效');
    }
    
    if (data.base_resp?.ret === 200013) {
      log('频率控制，将等待重试');
      throw new Error('FREQ_CONTROL');
    }
    
    if (data.base_resp?.ret !== 0) {
      throw new Error(`微信 API 错误: ${data.base_resp?.err_msg || data.base_resp?.ret}`);
    }
    
    const totalCount = data.app_msg_cnt || data.publish_page?.total_count || 0;
    const articleList = data.app_msg_list || data.publish_page?.publish_list || [];
    
    if (articleList.length === 0) {
      consecutiveEmpty++;
      if (consecutiveEmpty >= 2) break; // 连续 2 页空，结束
      begin += 20;
      continue;
    }
    
    consecutiveEmpty = 0;
    
    // 解析文章
    for (const article of articleList) {
      const parsedArticle = parseArticle(article);
      if (parsedArticle) {
        allArticles.push(parsedArticle);
      }
    }
    
    log(`第 ${i+1} 页: ${articleList.length} 篇，累计 ${allArticles.length} 篇（总数 ${totalCount}）`);
    
    // 如果已经获取足够或没有更多
    if (allArticles.length >= targetCount - existingCount + 10 || begin + 20 >= totalCount) {
      break;
    }
    
    begin += 20;
    await sleep(1000); // 每页间隔 1 秒
  }
  
  return allArticles;
}

function parseArticle(article: any): any {
  // 新版格式 (publish_list)
  if (article.publish_info) {
    const info = article.publish_info;
    return {
      appmsgid: article.appmsgid || article.msg_link?.match(/s\/([^?/]+)/)?.[1] || `pub_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      fakeid: '',
      title: info.title || '无标题',
      cover: info.cover || '',
      link: article.msg_link || '',
      digest: info.digest || '',
      create_time: article.create_time || Math.floor(Date.now() / 1000),
      position: 1
    };
  }
  
  // 旧版格式
  return {
    appmsgid: article.appmsgid || `old_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    fakeid: '',
    title: article.title || '无标题',
    cover: article.cover || article.cdn_url || '',
    link: article.link || article.content_url || '',
    digest: article.digest || article.description || '',
    create_time: article.create_time || article.update_time || Math.floor(Date.now() / 1000),
    position: 1
  };
}

async function saveArticles(client: any, fakeid: string, articles: any[], log: (msg: string) => void) {
  let saved = 0;
  let updated = 0;
  
  for (const article of articles) {
    if (!article.appmsgid || article.appmsgid === 'undefined') {
      log(`跳过无效 appmsgid: ${article.title}`);
      continue;
    }
    
    // 转换时间戳为日期格式
    let createTime: string | number = article.create_time;
    if (typeof createTime === 'number' || (typeof createTime === 'string' && /^\d+$/.test(createTime))) {
      createTime = new Date(parseInt(String(createTime)) * 1000).toISOString();
    }
    
    // 截断过长的字段
    const digest = (article.digest || '').substring(0, 500);
    const title = (article.title || '').substring(0, 500);
    
    try {
      // 先检查是否存在
      const { data: existing } = await client
        .from('articles')
        .select('appmsgid')
        .eq('appmsgid', article.appmsgid)
        .single();
      
      if (existing) {
        // 已存在，更新
        const { error } = await client
          .from('articles')
          .update({
            title,
            cover: article.cover,
            link: article.link,
            digest,
            create_time: createTime
          })
          .eq('appmsgid', article.appmsgid);
        
        if (!error) updated++;
      } else {
        // 新增
        const { error } = await client
          .from('articles')
          .insert({
            appmsgid: article.appmsgid,
            fakeid: fakeid,
            title,
            cover: article.cover,
            link: article.link,
            digest,
            create_time: createTime
          });
        
        if (!error) saved++;
        else log(`插入失败: ${error.message}`);
      }
    } catch (e: any) {
      // 可能是并发插入导致的重复，忽略
      if (!e.message?.includes('already exists')) {
        log(`保存异常: ${e.message}`);
      }
    }
  }
  
  if (saved > 0 || updated > 0) {
    log(`保存完成: 新增 ${saved} 篇，更新 ${updated} 篇`);
  }
  
  // 无论是否有新文章，都更新公众号的 article_count 和 last_synced_at
  const { count } = await client
    .from('articles')
    .select('*', { count: 'exact', head: true })
    .eq('fakeid', fakeid);
  
  await client
    .from('official_accounts')
    .update({ 
      article_count: count || 0,
      last_synced_at: new Date().toISOString()
    })
    .eq('fakeid', fakeid);
  
  log(`公众号文章数更新为: ${count}`);
  
  return saved;
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
