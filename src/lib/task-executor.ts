import { Task, TaskType, updateTaskStatus, getPendingTasks, createTask } from './task-manager';
import { supabase } from '@/storage/database/supabase-client';

/**
 * 任务执行结果
 */
export interface TaskResult {
  success: boolean;
  resultCount: number;
  data?: unknown;
  error?: string;
  shouldRetry?: boolean;
}

/**
 * 执行器配置
 */
const EXECUTOR_CONFIG = {
  // 不同 base_url 的请求间隔（毫秒）
  baseUrlIntervals: {
    'dajiala': 2000,      // 大家拉 2秒
    'wechat': 5000,       // 微信 5秒
    'default': 3000,      // 默认 3秒
  },
  // 最大重试次数
  maxRetry: 3,
};

/**
 * 执行单个任务
 */
export async function executeTask(task: Task): Promise<TaskResult> {
  try {
    // 根据任务类型执行不同的处理逻辑
    switch (task.task_type) {
      case 'article_sync':
        return await executeArticleSync(task);
      case 'dajiala_sync':
        return await executeDajialaSync(task);
      case 'search_sync':
        return await executeSearchSync(task);
      case 'dajiala_article':
        return await executeDajialaArticle(task);
      default:
        return { success: false, resultCount: 0, error: `未知任务类型: ${task.task_type}` };
    }
  } catch (error) {
    return {
      success: false,
      resultCount: 0,
      error: error instanceof Error ? error.message : String(error),
      shouldRetry: true,
    };
  }
}

/**
 * 执行文章同步任务
 */
async function executeArticleSync(task: Task): Promise<TaskResult> {
  const { fakeid, account_id, begin } = task.payload as {
    fakeid: string;
    account_id: number;
    begin: number;
  };

  // 获取账号信息
  const { data: account, error: accountError } = await supabase
    .from('accounts')
    .select('*')
    .eq('id', account_id)
    .single();

  if (accountError || !account) {
    return { success: false, resultCount: 0, error: '账号不存在' };
  }

  // 使用正确的微信 API URL
  const WECHAT_ARTICLES_URL = 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish';
  const count = 20;

  const url = new URL(WECHAT_ARTICLES_URL);
  url.searchParams.set('sub', 'list');
  url.searchParams.set('search_field', 'null');
  url.searchParams.set('begin', String(begin));
  url.searchParams.set('count', String(count));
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

  // 执行请求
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

  const data = await response.json();

  // 检查返回状态
  if (data.base_resp?.ret === 200003) {
    // Cookie 失效
    await supabase
      .from('accounts')
      .update({ is_valid: false })
      .eq('id', account_id);
    return { success: false, resultCount: 0, error: 'Cookie 失效', shouldRetry: false };
  }

  if (data.base_resp?.ret !== 0) {
    return { 
      success: false, 
      resultCount: 0, 
      error: data.base_resp?.err_msg || `微信API错误: ${data.base_resp?.ret}`,
      shouldRetry: true,
    };
  }

  // 解析文章数据 (appmsgpublish API 返回格式)
  const articles: Array<{
    appmsgid: string;
    title: string;
    cover: string;
    link: string;
    digest: string;
    create_time: number;
    itemidx: number;
  }> = [];
  
  try {
    const publishPage = JSON.parse(data.publish_page);
    for (const item of publishPage.publish_list || []) {
      const publishInfo = JSON.parse(item.publish_info);
      if (publishInfo.appmsgex && publishInfo.appmsgex.length > 0) {
        const article = publishInfo.appmsgex[0];
        articles.push({
          appmsgid: String(article.appmsgid),
          title: article.title,
          cover: article.cover,
          link: article.link,
          digest: article.digest || '',
          create_time: article.create_time,
          itemidx: article.itemidx || 1,
        });
      }
    }
  } catch {
    return { success: false, resultCount: 0, error: '解析文章数据失败' };
  }

  let savedCount = 0;

  for (const article of articles) {
    const { error: insertError } = await supabase
      .from('articles')
      .upsert({
        appmsgid: article.appmsgid,
        fakeid: fakeid,
        title: article.title,
        cover: article.cover,
        link: article.link,
        digest: article.digest,
        create_time: new Date(article.create_time * 1000).toISOString(),
        is_deleted: false,
        position: article.itemidx || 1,
      }, {
        onConflict: 'appmsgid',
        ignoreDuplicates: false,
      });

    if (!insertError) {
      savedCount++;
    }
  }

  // 更新公众号同步状态
  const newSyncedCount = begin + articles.length;
  await supabase
    .from('official_accounts')
    .update({
      last_synced_at: new Date().toISOString(),
      synced_article_count: newSyncedCount,
    })
    .eq('fakeid', fakeid);

  // 检查是否还有更多文章需要同步
  const hasMore = articles.length === 20;
  if (hasMore) {
    // 获取公众号的总文章数
    const { data: account } = await supabase
      .from('official_accounts')
      .select('wechat_article_count, nickname')
      .eq('fakeid', fakeid)
      .single();

    const totalArticles = account?.wechat_article_count || 0;
    const remaining = totalArticles - newSyncedCount;

    if (remaining > 0) {
      // 检查是否已有待处理的后续任务
      const { data: existingTasks } = await supabase
        .from('task_queue')
        .select('id')
        .eq('task_type', 'article_sync')
        .eq('related_id', fakeid)
        .eq('status', 'pending')
        .limit(1);

      if (!existingTasks || existingTasks.length === 0) {
        // 创建后续同步任务，延迟 30 秒执行
        await createTask({
          taskType: 'article_sync',
          payload: { fakeid, account_id, begin: newSyncedCount },
          relatedId: fakeid,
          delaySeconds: 30,
        });
        console.log(`[任务队列] 已创建 ${account?.nickname || fakeid} 的后续同步任务，剩余 ${remaining} 篇`);
      }
    }
  }

  return {
    success: true,
    resultCount: savedCount,
    data: { hasMore, nextBegin: newSyncedCount },
  };
}

/**
 * 执行大家拉同步任务
 */
async function executeDajialaSync(task: Task): Promise<TaskResult> {
  const { keyword, page } = task.payload as { keyword: string; page: number };

  // 大家拉 API 配置
  const DJL_TOKEN = process.env.DAJIALA_TOKEN || '';
  
  const response = await fetch('https://www.dajiala.com/fbmain/search/v1/senior_search/name', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'accesstoken': DJL_TOKEN,
    },
    body: JSON.stringify({
      kw: keyword,
      page: page,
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

  // 大家拉API返回 error_code 而不是 code
  if (data.error_code !== 0) {
    return {
      success: false,
      resultCount: 0,
      error: data.msg || `大家拉API错误: ${data.error_code}`,
      shouldRetry: true,
    };
  }

  // 大家拉API返回 accounts 而不是 list
  const list = data.data?.accounts || [];
  let savedCount = 0;

  for (const item of list) {
    // 查找是否已存在（使用 mid 作为大家拉ID）
    let { data: existing } = await supabase
      .from('official_accounts')
      .select('fakeid')
      .or(`nickname.eq.${item.mp_name},dajiala_id.eq.${item.mid}`)
      .maybeSingle();

    const record = {
      nickname: item.mp_name,
      round_head_img: item.avatar,
      service_type: item.account_type === 1 ? 1 : 2, // 1=订阅号, 其他
      fans: item.fans?.toString(),
      avg_readnum: item.avg_top_read?.toString(),
      avg_praise: item.avg_top_praise?.toString(),
      dajiala_index: item.dajiala_index?.toString(),
      dajiala_id: item.mid,
      register_time: item.register_time,
      latest_publish: item.lastest_publish,
      signature: item.desc,
      alias: item.wxid,
    };

    if (existing) {
      await supabase
        .from('official_accounts')
        .update(record)
        .eq('fakeid', existing.fakeid);
    } else {
      await supabase
        .from('official_accounts')
        .insert({
          fakeid: `dajiala_${item.mid}`,
          ...record,
        });
    }
    savedCount++;
  }

  return {
    success: true,
    resultCount: savedCount,
    data: { 
      hasMore: list.length === 10, 
      total: data.data?.total || 0,
      nextPage: page + 1,
    },
  };
}

/**
 * 执行搜索同步任务（使用大家拉 API）
 */
async function executeSearchSync(task: Task): Promise<TaskResult> {
  const { keyword, page } = task.payload as {
    keyword: string;
    page: number;
  };

  const DJL_TOKEN = process.env.DAJIALA_TOKEN || '';

  // 执行大家拉搜索
  const response = await fetch('https://www.dajiala.com/fbmain/search/v1/senior_search/name', {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'accesstoken': DJL_TOKEN,
    },
    body: JSON.stringify({
      kw: keyword,
      page: page,
      num: 100, // 每页 100 条
      extra: 0,
      area: '',
      dajiala_index: '',
      fans: '0',
      filter_kw: '',
      industries: '0,',
      kw_type: 0,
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

  if (data.code !== 0) {
    return { success: false, resultCount: 0, error: data.msg || '大家拉搜索失败' };
  }

  const accounts = data.data?.accounts || [];
  const total = data.data?.total || 0;
  let savedCount = 0;

  for (const item of accounts) {
    // biz 就是微信 fakeid
    const fakeid = item.biz;
    if (!fakeid) continue;

    const { error } = await supabase
      .from('official_accounts')
      .upsert({
        fakeid: fakeid,
        nickname: item.mp_name,
        alias: item.mp_id,
        round_head_img: item.image_url,
        service_type: item.type === '订阅号' ? 1 : 2,
        signature: item.sign,
        verify_status: item.is_verify ? 2 : 0,
        dajiala_id: item.mid,
        fans: item.fans,
        avg_readnum: item.avg_readnum,
        avg_praise: item.avg_praise,
        dajiala_index: item.dajiala_index,
        external_data: {
          zhuti: item.zhuti,
          city: item.city,
          register_time: item.register_time,
          week_article_count: item.week_article_count,
          publish_total: item.publish_total,
        },
        last_synced_at: new Date().toISOString(),
      }, { onConflict: 'fakeid' });

    if (!error) savedCount++;
  }

  return { 
    success: true, 
    resultCount: savedCount,
    data: { total, hasMore: page * 100 < total }
  };
}

/**
 * 执行大家拉文章同步任务
 */
async function executeDajialaArticle(task: Task): Promise<TaskResult> {
  const { dajiala_id, fakeid, page } = task.payload as {
    dajiala_id?: number;
    fakeid?: string;
    page: number;
  };

  const DJL_TOKEN = process.env.DAJIALA_TOKEN || '';

  const params = new URLSearchParams({
    id: dajiala_id?.toString() || '',
    fakeid: fakeid || '',
    page: page.toString(),
    num: '20',
  });

  const response = await fetch(`https://www.dajiala.com/fbmain/monitor/v3/article_list?${params}`, {
    headers: { 'accesstoken': DJL_TOKEN },
  });

  const data = await response.json();

  if (data.code !== 0) {
    return {
      success: false,
      resultCount: 0,
      error: data.msk || '大家拉文章API错误',
      shouldRetry: true,
    };
  }

  const articles = data.data?.list || [];
  let savedCount = 0;

  for (const article of articles) {
    // 更新文章的阅读数和点赞数
    const { error } = await supabase
      .from('articles')
      .update({
        read_count: article.readnum,
        like_count: article.praisenum,
      })
      .eq('link', article.url);

    if (!error) savedCount++;
  }

  return {
    success: true,
    resultCount: savedCount,
    data: { hasMore: articles.length === 20 },
  };
}

/**
 * 处理任务执行结果
 */
export async function handleTaskResult(
  task: Task,
  result: TaskResult
): Promise<void> {
  if (result.success) {
    await updateTaskStatus(task.id, {
      status: 'completed',
      lastResponse: result.data as Record<string, unknown>,
      resultCount: result.resultCount,
    });
  } else {
    // 检查是否需要重试
    if (result.shouldRetry && task.retry_count < task.max_retry) {
      await updateTaskStatus(task.id, {
        status: 'pending',
        lastError: result.error,
      });
      
      // 增加重试计数
      await supabase
        .from('task_queue')
        .update({ 
          retry_count: task.retry_count + 1,
          next_run_at: new Date(Date.now() + 60000).toISOString(), // 1分钟后重试
        })
        .eq('id', task.id);
    } else {
      await updateTaskStatus(task.id, {
        status: 'failed',
        lastError: result.error,
      });
    }
  }
}

/**
 * 运行任务处理器
 * 从队列中获取任务并执行
 */
export async function runTaskProcessor(batchSize: number = 5): Promise<{
  processed: number;
  success: number;
  failed: number;
}> {
  const tasks = await getPendingTasks(batchSize);
  
  let processed = 0;
  let success = 0;
  let failed = 0;

  for (const task of tasks) {
    // 标记为处理中
    await updateTaskStatus(task.id, { status: 'processing' });
    processed++;

    // 执行任务
    const result = await executeTask(task);
    
    // 处理结果
    await handleTaskResult(task, result);

    if (result.success) {
      success++;
    } else {
      failed++;
    }

    // 根据 base_url 等待
    const baseUrl = task.base_url?.split('/')[0] || 'default';
    const interval = EXECUTOR_CONFIG.baseUrlIntervals[baseUrl as keyof typeof EXECUTOR_CONFIG.baseUrlIntervals] 
      || EXECUTOR_CONFIG.baseUrlIntervals.default;
    
    await new Promise(resolve => setTimeout(resolve, interval));
  }

  return { processed, success, failed };
}
