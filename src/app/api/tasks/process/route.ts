import { NextRequest, NextResponse } from 'next/server';
import { runTaskProcessor, executeTask, handleTaskResult } from '@/lib/task-executor';
import { getPendingTasks, updateTaskStatus, getTaskStats } from '@/lib/task-manager';
import { requireAdmin } from '@/lib/admin-auth';

/**
 * POST /api/tasks/process - 执行任务
 */
export async function POST(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    let body = {};
    try {
      const text = await request.text();
      if (text) {
        body = JSON.parse(text);
      }
    } catch {
      // body 为空或解析失败，使用默认值
    }
    
    const { action, batchSize = 1, taskId } = body as { action?: string; batchSize?: number; taskId?: number };

    // 执行指定任务
    if (action === 'single' && taskId) {
      const tasks = await getPendingTasks(10);
      const task = tasks.find(t => t.id === taskId);
      
      if (!task) {
        return NextResponse.json({ success: false, error: '任务不存在或不在待执行状态' }, { status: 404 });
      }

      // 标记为处理中
      await updateTaskStatus(task.id, { status: 'processing' });

      // 执行任务
      const result = await executeTask(task);
      
      // 处理结果
      await handleTaskResult(task, result);

      return NextResponse.json({
        success: true,
        data: {
          taskId: task.id,
          taskType: task.task_type,
          result,
        },
      });
    }

    // 批量执行任务（默认行为）
    const result = await runTaskProcessor(batchSize);

    return NextResponse.json({
      success: true,
      data: result,
      message: `处理了 ${result.processed} 个任务，成功 ${result.success} 个，失败 ${result.failed} 个`,
    });
  } catch (error) {
    console.error('执行任务失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '执行失败' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/tasks/process - 获取执行状态
 */
export async function GET(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const stats = await getTaskStats();
    const pendingTasks = await getPendingTasks(5);

    return NextResponse.json({
      success: true,
      data: {
        stats,
        nextTasks: pendingTasks.map(t => ({
          id: t.id,
          taskType: t.task_type,
          relatedId: t.related_id,
          pageIndex: t.page_index,
          createdAt: t.created_at,
        })),
      },
    });
  } catch (error) {
    console.error('获取执行状态失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '获取失败' },
      { status: 500 }
    );
  }
}
