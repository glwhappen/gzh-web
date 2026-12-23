import { NextRequest, NextResponse } from 'next/server';
import { createTasks, TaskType } from '@/lib/task-manager';
import { requireAdmin } from '@/lib/admin-auth';

/**
 * POST /api/tasks/sync/dajiala - 创建大家拉同步任务
 * 
 * 为关键词搜索创建大家拉数据同步任务队列
 */
export async function POST(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const body = await request.json();
    const { keyword, totalPages, delayBetweenPages = 30 } = body;

    // 空关键词表示获取所有公众号
    const searchKeyword = keyword || '';
    
    if (keyword === undefined || keyword === null) {
      return NextResponse.json({ success: false, error: '缺少 keyword 参数（传空字符串表示获取所有公众号）' }, { status: 400 });
    }

    // 先查询第一页，获取总数
    const DJL_TOKEN = process.env.DAJIALA_TOKEN || '';
    
    const response = await fetch('https://www.dajiala.com/fbmain/search/v1/senior_search/name', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'accesstoken': DJL_TOKEN,
      },
      body: JSON.stringify({
        kw: searchKeyword,
        page: 1,
        num: 10,
        extra: 0,
      }),
    });

    const data = await response.json();

    // 大家拉API返回 error_code 而不是 code
    if (data.error_code !== 0) {
      return NextResponse.json({ 
        success: false, 
        error: data.msg || '大家拉API错误' 
      }, { status: 400 });
    }

    const total = data.data?.total || 0;
    const pageSize = 10;
    const actualTotalPages = Math.ceil(total / pageSize);

    // 确定要同步的页数
    const pagesToSync = totalPages ? Math.min(totalPages, actualTotalPages) : actualTotalPages;

    // 创建任务队列
    const tasks = [];
    for (let page = 1; page <= pagesToSync; page++) {
      tasks.push({
        taskType: 'dajiala_sync' as TaskType,
        payload: {
          keyword: searchKeyword,
          page,
        },
        priority: 10 - page, // 第一页优先级最高
        baseUrl: 'dajiala',
        relatedId: searchKeyword || '__all__',
        relatedType: searchKeyword ? 'search_keyword' : 'all_accounts',
        pageIndex: page - 1, // 从0开始
        pageTotal: pagesToSync,
        delaySeconds: (page - 1) * delayBetweenPages,
      });
    }

    const createdTasks = await createTasks(tasks);

    return NextResponse.json({
      success: true,
      data: {
        keyword,
        total,
        totalPages: actualTotalPages,
        pagesToSync,
        tasksCreated: createdTasks.length,
        tasks: createdTasks.map(t => ({ id: t.id, pageIndex: t.page_index + 1 })),
      },
    });
  } catch (error) {
    console.error('创建大家拉同步任务失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '创建失败' },
      { status: 500 }
    );
  }
}
