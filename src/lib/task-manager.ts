import { supabase } from '@/storage/database/supabase-client';
import { NextResponse } from 'next/server';

/**
 * 任务类型定义
 */
export type TaskType = 'article_sync' | 'dajiala_sync' | 'search_sync' | 'dajiala_article';

export type TaskStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface TaskPayload {
  [key: string]: unknown;
}

export interface Task {
  id: number;
  task_type: TaskType;
  priority: number;
  status: TaskStatus;
  payload: TaskPayload;
  base_url: string | null;
  request_url: string | null;
  request_method: string;
  request_headers: Record<string, string> | null;
  request_body: Record<string, unknown> | null;
  related_id: string | null;
  related_type: string | null;
  page_index: number;
  page_total: number | null;
  retry_count: number;
  max_retry: number;
  last_error: string | null;
  last_response: Record<string, unknown> | null;
  result_count: number;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  next_run_at: string;
}

/**
 * 创建任务
 */
export async function createTask(params: {
  taskType: TaskType;
  payload: TaskPayload;
  priority?: number;
  baseUrl?: string;
  requestUrl?: string;
  requestMethod?: 'GET' | 'POST';
  requestHeaders?: Record<string, string>;
  requestBody?: Record<string, unknown>;
  relatedId?: string;
  relatedType?: string;
  pageIndex?: number;
  pageTotal?: number;
  maxRetry?: number;
  delaySeconds?: number;
}): Promise<Task> {
  const nextRunAt = params.delaySeconds 
    ? new Date(Date.now() + params.delaySeconds * 1000).toISOString()
    : new Date().toISOString();

  const { data, error } = await supabase
    .from('task_queue')
    .insert({
      task_type: params.taskType,
      priority: params.priority ?? 0,
      status: 'pending',
      payload: params.payload,
      base_url: params.baseUrl ?? null,
      request_url: params.requestUrl ?? null,
      request_method: params.requestMethod ?? 'GET',
      request_headers: params.requestHeaders ?? null,
      request_body: params.requestBody ?? null,
      related_id: params.relatedId ?? null,
      related_type: params.relatedType ?? null,
      page_index: params.pageIndex ?? 0,
      page_total: params.pageTotal ?? null,
      max_retry: params.maxRetry ?? 3,
      next_run_at: nextRunAt,
    })
    .select()
    .single();

  if (error) {
    throw new Error(`创建任务失败: ${error.message}`);
  }

  return data as Task;
}

/**
 * 批量创建任务
 */
export async function createTasks(tasks: Array<{
  taskType: TaskType;
  payload: TaskPayload;
  priority?: number;
  baseUrl?: string;
  requestUrl?: string;
  requestMethod?: 'GET' | 'POST';
  requestHeaders?: Record<string, string>;
  requestBody?: Record<string, unknown>;
  relatedId?: string;
  relatedType?: string;
  pageIndex?: number;
  pageTotal?: number;
  maxRetry?: number;
  delaySeconds?: number;
}>): Promise<Task[]> {
  const now = new Date();
  const records = tasks.map((t, index) => ({
    task_type: t.taskType,
    priority: t.priority ?? 0,
    status: 'pending',
    payload: t.payload,
    base_url: t.baseUrl ?? null,
    request_url: t.requestUrl ?? null,
    request_method: t.requestMethod ?? 'GET',
    request_headers: t.requestHeaders ?? null,
    request_body: t.requestBody ?? null,
    related_id: t.relatedId ?? null,
    related_type: t.relatedType ?? null,
    page_index: t.pageIndex ?? 0,
    page_total: t.pageTotal ?? null,
    max_retry: t.maxRetry ?? 3,
    next_run_at: t.delaySeconds 
      ? new Date(now.getTime() + t.delaySeconds * 1000).toISOString()
      : now.toISOString(),
  }));

  const { data, error } = await supabase
    .from('task_queue')
    .insert(records)
    .select();

  if (error) {
    console.error('[TaskManager] 批量创建任务失败:', error);
    throw new Error(`批量创建任务失败: ${error.message || JSON.stringify(error)}`);
  }

  return data as Task[];
}

/**
 * 获取待执行任务（按不同 base_url 各取一条，无 base_url 的任务单独处理）
 */
export async function getPendingTasks(limit: number = 5): Promise<Task[]> {
  // 使用本地时间进行比较
  const now = new Date();
  
  // 先获取所有不同的 base_url（包含 null）
  const { data: baseUrlData, error: urlError } = await supabase
    .from('task_queue')
    .select('base_url')
    .eq('status', 'pending')
    .lte('next_run_at', now.toISOString())
    .order('priority', { ascending: false })
    .order('created_at', { ascending: true });

  if (urlError || !baseUrlData) {
    return [];
  }

  // 获取不同的 base_url（保留 null，用 '__null__' 标记）
  const uniqueBaseUrls = [...new Set(
    baseUrlData.map(t => t.base_url || '__null__')
  )];

  // 对每个 base_url 取一条任务
  const tasks: Task[] = [];
  for (const baseUrl of uniqueBaseUrls) {
    if (tasks.length >= limit) break;

    // 构建查询条件
    let query = supabase
      .from('task_queue')
      .select('*')
      .eq('status', 'pending')
      .lte('next_run_at', now.toISOString())
      .order('priority', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1);

    // 如果是 null 标记，查询 base_url 为 null 的任务
    if (baseUrl === '__null__') {
      query = query.is('base_url', null);
    } else {
      query = query.eq('base_url', baseUrl);
    }

    const { data, error } = await query.single();

    if (!error && data) {
      tasks.push(data as Task);
    }
  }

  return tasks;
}

/**
 * 获取任务列表
 */
export async function getTasks(params: {
  status?: TaskStatus;
  taskType?: TaskType;
  relatedId?: string;
  limit?: number;
  offset?: number;
}): Promise<{ tasks: Task[]; total: number }> {
  let query = supabase
    .from('task_queue')
    .select('*', { count: 'exact' });

  if (params.status) {
    query = query.eq('status', params.status);
  }
  if (params.taskType) {
    query = query.eq('task_type', params.taskType);
  }
  if (params.relatedId) {
    query = query.eq('related_id', params.relatedId);
  }

  query = query
    .order('created_at', { ascending: false })
    .range(params.offset ?? 0, (params.offset ?? 0) + (params.limit ?? 20) - 1);

  const { data, error, count } = await query;

  if (error) {
    throw new Error(`获取任务列表失败: ${error.message}`);
  }

  return { tasks: data as Task[], total: count ?? 0 };
}

/**
 * 更新任务状态
 */
export async function updateTaskStatus(
  taskId: number,
  params: {
    status: TaskStatus;
    lastError?: string;
    lastResponse?: Record<string, unknown>;
    resultCount?: number;
  }
): Promise<Task> {
  const updateData: Record<string, unknown> = {
    status: params.status,
  };

  if (params.status === 'processing') {
    updateData.started_at = new Date().toISOString();
  } else if (params.status === 'completed' || params.status === 'failed') {
    updateData.completed_at = new Date().toISOString();
  }

  if (params.lastError !== undefined) {
    updateData.last_error = params.lastError;
  }
  if (params.lastResponse !== undefined) {
    updateData.last_response = params.lastResponse;
  }
  if (params.resultCount !== undefined) {
    updateData.result_count = params.resultCount;
  }

  const { data, error } = await supabase
    .from('task_queue')
    .update(updateData)
    .eq('id', taskId)
    .select()
    .single();

  if (error) {
    throw new Error(`更新任务状态失败: ${error.message}`);
  }

  return data as Task;
}

/**
 * 重试失败的任务
 */
export async function retryFailedTask(taskId: number): Promise<Task> {
  const { data: task, error: fetchError } = await supabase
    .from('task_queue')
    .select('*')
    .eq('id', taskId)
    .single();

  if (fetchError || !task) {
    throw new Error('任务不存在');
  }

  if (task.status !== 'failed') {
    throw new Error('只能重试失败的任务');
  }

  const { data, error } = await supabase
    .from('task_queue')
    .update({
      status: 'pending',
      retry_count: task.retry_count + 1,
      last_error: null,
      next_run_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .select()
    .single();

  if (error) {
    throw new Error(`重试任务失败: ${error.message}`);
  }

  return data as Task;
}

/**
 * 取消任务
 */
export async function cancelTask(taskId: number): Promise<Task> {
  const { data, error } = await supabase
    .from('task_queue')
    .update({ status: 'cancelled' })
    .eq('id', taskId)
    .in('status', ['pending', 'processing'])
    .select()
    .single();

  if (error) {
    throw new Error(`取消任务失败: ${error.message}`);
  }

  return data as Task;
}

/**
 * 清理过期的待执行任务：pending/processing 超过指定天数的任务自动取消，
 * 防止任务队列长期积压（历史上曾积压几十条数月前的任务）
 */
export async function cancelStaleTasks(maxAgeDays: number = 7): Promise<number> {
  const cutoff = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from('task_queue')
    .update({
      status: 'cancelled',
      last_error: `任务超过 ${maxAgeDays} 天未执行，自动取消`,
      completed_at: new Date().toISOString(),
    })
    .in('status', ['pending', 'processing'])
    .lt('created_at', cutoff)
    .select('id');

  if (error) {
    console.error('[任务队列] 清理过期任务失败:', error);
    return 0;
  }

  const count = data?.length || 0;
  if (count > 0) {
    console.log(`[任务队列] 已自动取消 ${count} 个超过 ${maxAgeDays} 天的任务`);
  }
  return count;
}

/**
 * 获取任务统计
 */
export async function getTaskStats(): Promise<{
  total: number;
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  cancelled: number;
  byType: Record<TaskType, number>;
  byBaseUrl: Record<string, number>;
}> {
  const { data, error } = await supabase
    .from('task_queue')
    .select('status, task_type, base_url');

  if (error) {
    throw new Error(`获取任务统计失败: ${error.message}`);
  }

  const stats = {
    total: data.length,
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    byType: {} as Record<TaskType, number>,
    byBaseUrl: {} as Record<string, number>,
  };

  for (const item of data) {
    // 按状态统计
    const status = item.status as TaskStatus;
    if (status in stats) {
      stats[status]++;
    }

    // 按类型统计
    const taskType = item.task_type as TaskType;
    stats.byType[taskType] = (stats.byType[taskType] ?? 0) + 1;

    // 按 base_url 统计
    const baseUrl = item.base_url ?? 'unknown';
    stats.byBaseUrl[baseUrl] = (stats.byBaseUrl[baseUrl] ?? 0) + 1;
  }

  return stats;
}

/**
 * 为公众号创建大家拉同步任务
 * 用于补充粉丝数、均阅等数据
 */
export async function createDajialaSyncTasks(params: {
  keyword: string;
  fakeid?: string;
  wxid?: string;
  totalPages?: number;
  delayBetweenPages?: number;
}): Promise<{ created: number; taskIds: number[] }> {
  const { keyword, fakeid, wxid, totalPages = 1, delayBetweenPages = 60 } = params;
  const taskIds: number[] = [];

  // 创建大家拉搜索任务
  for (let page = 0; page < totalPages; page++) {
    const payload: Record<string, unknown> = {
      kw: keyword,
      page,
      num: 10,
      extra: 0,
    };

    // 创建任务
    const delaySeconds = page * delayBetweenPages;
    
    const task = await createTask({
      taskType: 'dajiala_sync',
      payload,
      baseUrl: 'https://www.dajiala.com',
      relatedId: fakeid || undefined,
      relatedType: fakeid ? 'official_account' : undefined,
      pageIndex: page,
      pageTotal: totalPages,
      delaySeconds,
    });

    if (task) {
      taskIds.push(task.id);
    }
  }

  return { created: taskIds.length, taskIds };
}
