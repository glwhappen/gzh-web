import { NextRequest, NextResponse } from 'next/server';
import { createTasks, TaskType } from '@/lib/task-manager';
import { supabase } from '@/storage/database/supabase-client';
import { requireAdmin } from '@/lib/admin-auth';

/**
 * POST /api/tasks/sync/articles - 创建文章同步任务
 * 
 * 为指定公众号创建文章同步任务队列
 */
export async function POST(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const body = await request.json();
    const { fakeid, accountId, forceSync = false, totalPages } = body;

    if (!fakeid) {
      return NextResponse.json({ success: false, error: '缺少 fakeid' }, { status: 400 });
    }

    // 获取公众号信息
    const { data: accountInfo, error: accountError } = await supabase
      .from('official_accounts')
      .select('fakeid, nickname, wechat_article_count, synced_article_count, account_id')
      .eq('fakeid', fakeid)
      .single();

    if (accountError && !accountError.message.includes('No rows')) {
      return NextResponse.json({ success: false, error: '查询公众号失败' }, { status: 500 });
    }

    if (!accountInfo) {
      return NextResponse.json({ success: false, error: '公众号不存在' }, { status: 404 });
    }

    // 获取账号ID
    let effectiveAccountId = accountId;
    if (!effectiveAccountId) {
      // 查找默认账号
      const { data: defaultAccount } = await supabase
        .from('accounts')
        .select('id')
        .eq('is_default', true)
        .eq('is_valid', true)
        .single();
      
      effectiveAccountId = defaultAccount?.id;
    }

    if (!effectiveAccountId) {
      return NextResponse.json({ success: false, error: '没有可用的账号' }, { status: 400 });
    }

    // 计算需要同步的页数
    const totalArticles = accountInfo.wechat_article_count || 0;
    const syncedArticles = accountInfo.synced_article_count || 0;
    const articlesPerPage = 20;

    let pagesToSync: number;
    if (totalPages) {
      // 用户指定了页数
      pagesToSync = totalPages;
    } else if (forceSync || syncedArticles === 0) {
      // 强制同步或首次同步，同步所有页
      pagesToSync = Math.ceil(totalArticles / articlesPerPage) || 1;
    } else {
      // 增量同步，从已同步位置开始
      const startPage = Math.max(0, Math.floor((syncedArticles - 20) / articlesPerPage));
      pagesToSync = Math.ceil(totalArticles / articlesPerPage) - startPage;
    }

    // 创建任务队列
    const tasks = [];
    const startPage = forceSync ? 0 : Math.max(0, Math.floor((syncedArticles - 20) / articlesPerPage));

    for (let i = 0; i < pagesToSync; i++) {
      tasks.push({
        taskType: 'article_sync' as TaskType,
        payload: {
          fakeid,
          account_id: effectiveAccountId,
          begin: (startPage + i) * articlesPerPage,
        },
        priority: 10 - i, // 越早的页优先级越高
        baseUrl: 'wechat',
        relatedId: fakeid,
        relatedType: 'official_account',
        pageIndex: startPage + i,
        pageTotal: pagesToSync,
        delaySeconds: i * 30, // 每页延迟30秒
      });
    }

    const createdTasks = await createTasks(tasks);

    // 更新公众号同步状态
    await supabase
      .from('official_accounts')
      .update({ is_syncing: true })
      .eq('fakeid', fakeid);

    return NextResponse.json({
      success: true,
      data: {
        fakeid,
        nickname: accountInfo.nickname,
        totalArticles,
        syncedArticles,
        pagesToSync,
        tasksCreated: createdTasks.length,
        tasks: createdTasks.map(t => ({ id: t.id, pageIndex: t.page_index })),
      },
    });
  } catch (error) {
    console.error('创建文章同步任务失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '创建失败' },
      { status: 500 }
    );
  }
}
