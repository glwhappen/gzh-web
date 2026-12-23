/**
 * 文章同步队列
 * 用于在添加公众号后异步拉取文章列表
 * 避免并发请求导致风控
 */

// 同步任务类型
interface SyncTask {
  fakeid: string;
  nickname: string;
  addedAt: number;
}

// 任务队列
let syncQueue: SyncTask[] = [];
let isProcessing = false;
let lastSyncTime = 0;

// 最小间隔时间（毫秒）
const MIN_INTERVAL = 5000; // 5秒
const MAX_INTERVAL = 30000; // 30秒

// 随机延迟
function getRandomDelay(): number {
  return MIN_INTERVAL + Math.random() * (MAX_INTERVAL - MIN_INTERVAL);
}

// 添加任务到队列
export function addToSyncQueue(fakeid: string, nickname: string): void {
  // 检查是否已在队列中
  if (syncQueue.some(task => task.fakeid === fakeid)) {
    console.log(`[同步队列] ${nickname} 已在队列中，跳过`);
    return;
  }

  syncQueue.push({
    fakeid,
    nickname,
    addedAt: Date.now()
  });

  console.log(`[同步队列] 添加 ${nickname} 到同步队列，当前队列长度: ${syncQueue.length}`);

  // 如果没有在处理，启动处理
  if (!isProcessing) {
    processQueue();
  }
}

// 处理队列
async function processQueue(): Promise<void> {
  if (syncQueue.length === 0) {
    isProcessing = false;
    console.log('[同步队列] 队列为空，停止处理');
    return;
  }

  isProcessing = true;

  // 计算需要等待的时间
  const now = Date.now();
  const elapsed = now - lastSyncTime;
  const delay = getRandomDelay();
  const waitTime = Math.max(0, delay - elapsed);

  if (waitTime > 0) {
    console.log(`[同步队列] 等待 ${(waitTime / 1000).toFixed(1)} 秒后处理下一个任务`);
    await new Promise(resolve => setTimeout(resolve, waitTime));
  }

  // 取出第一个任务
  const task = syncQueue.shift();
  if (!task) {
    isProcessing = false;
    return;
  }

  console.log(`[同步队列] 开始处理 ${task.nickname} 的文章同步`);

  try {
    // 调用文章同步 API（只获取第一页来得到总数）
    const baseUrl = process.env.APP_BASE_URL
      || (process.env.DEPLOY_RUN_PORT ? `http://localhost:${process.env.DEPLOY_RUN_PORT}` : null)
      || 'http://localhost:5000';
    
    const response = await fetch(
      `${baseUrl}/api/official-accounts/${encodeURIComponent(task.fakeid)}/articles?forceSync=true&firstPageOnly=true`,
      { method: 'GET' }
    );

    if (response.ok) {
      const data = await response.json();
      console.log(`[同步队列] ${task.nickname} 同步完成, 文章总数: ${data.account?.wechatArticleCount || '未知'}`);
    } else {
      console.error(`[同步队列] ${task.nickname} 同步失败: ${response.status}`);
    }
  } catch (error) {
    console.error(`[同步队列] ${task.nickname} 同步出错:`, error);
  }

  lastSyncTime = Date.now();

  // 处理下一个任务
  processQueue();
}

// 获取队列状态
export function getQueueStatus(): { length: number; isProcessing: boolean } {
  return {
    length: syncQueue.length,
    isProcessing
  };
}

// 清空队列
export function clearQueue(): void {
  syncQueue = [];
  console.log('[同步队列] 队列已清空');
}
