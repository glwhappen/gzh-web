import { NextRequest, NextResponse } from 'next/server';
import {
  createTask,
  createTasks,
  getTasks,
  getTaskStats,
  retryFailedTask,
  cancelTask,
  TaskType,
  TaskStatus,
} from '@/lib/task-manager';
import { requireAdmin } from '@/lib/admin-auth';

/**
 * GET /api/tasks - 获取任务列表或统计
 */
export async function GET(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');

    // 获取统计信息
    if (action === 'stats') {
      const stats = await getTaskStats();
      return NextResponse.json({ success: true, data: stats });
    }

    // 获取任务列表
    const status = searchParams.get('status') as TaskStatus | null;
    const taskType = searchParams.get('taskType') as TaskType | null;
    const relatedId = searchParams.get('relatedId');
    const page = parseInt(searchParams.get('page') || '1', 10);
    const pageSize = parseInt(searchParams.get('pageSize') || '20', 10);

    const { tasks, total } = await getTasks({
      status: status || undefined,
      taskType: taskType || undefined,
      relatedId: relatedId || undefined,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });

    // 同时获取统计信息
    const stats = await getTaskStats();

    return NextResponse.json({
      success: true,
      data: tasks,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
      stats,
    });
  } catch (error) {
    console.error('获取任务列表失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '获取失败' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/tasks - 创建任务
 */
export async function POST(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const body = await request.json();
    const { action, tasks, ...params } = body;

    // 重试失败任务
    if (action === 'retry') {
      const taskId = body.taskId;
      if (!taskId) {
        return NextResponse.json({ success: false, error: '缺少 taskId' }, { status: 400 });
      }
      const task = await retryFailedTask(taskId);
      return NextResponse.json({ success: true, data: task });
    }

    // 取消任务
    if (action === 'cancel') {
      const taskId = body.taskId;
      if (!taskId) {
        return NextResponse.json({ success: false, error: '缺少 taskId' }, { status: 400 });
      }
      const task = await cancelTask(taskId);
      return NextResponse.json({ success: true, data: task });
    }

    // 批量创建任务
    if (tasks && Array.isArray(tasks)) {
      const created = await createTasks(tasks);
      return NextResponse.json({
        success: true,
        data: created,
        count: created.length,
      });
    }

    // 创建单个任务
    const {
      taskType,
      payload,
      priority,
      baseUrl,
      requestUrl,
      requestMethod,
      requestHeaders,
      requestBody,
      relatedId,
      relatedType,
      pageIndex,
      pageTotal,
      maxRetry,
      delaySeconds,
    } = params;

    if (!taskType || !payload) {
      return NextResponse.json(
        { success: false, error: '缺少 taskType 或 payload' },
        { status: 400 }
      );
    }

    const task = await createTask({
      taskType: taskType as TaskType,
      payload,
      priority,
      baseUrl,
      requestUrl,
      requestMethod,
      requestHeaders,
      requestBody,
      relatedId,
      relatedType,
      pageIndex,
      pageTotal,
      maxRetry,
      delaySeconds,
    });

    return NextResponse.json({ success: true, data: task });
  } catch (error) {
    console.error('创建任务失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '创建失败' },
      { status: 500 }
    );
  }
}
