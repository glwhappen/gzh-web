import { supabase } from '@/storage/database/supabase-client';

export interface MonitorConfig {
  fakeid: string;
  nickname: string;
  monitorInterval: number | null;
  lastMonitoredAt: string | null;
}

export class MonitorService {
  private static MIN_INTERVAL = 30;
  private static MAX_INTERVAL = 240; // 最大4小时
  private static SCAN_INTERVAL = 30;
  
  // 并发控制
  private static MAX_CONCURRENT = 3; // 最多同时处理3个公众号
  private static MAX_PER_SCAN = 12; // 每轮扫描最多处理12个，防止大量账号同时到期造成请求挤兑
  private static MIN_REQUEST_INTERVAL = 5000; // 最小请求间隔5秒
  private static MAX_REQUEST_INTERVAL = 10000; // 最大请求间隔10秒
  private static ERROR_RETRY_DELAY = 60000; // 错误重试延迟60秒
  
  private static lastRequestTime = 0; // 上次请求时间

  // 获取随机延迟
  private static getRandomDelay(): number {
    return this.MIN_REQUEST_INTERVAL + 
      Math.random() * (this.MAX_REQUEST_INTERVAL - this.MIN_REQUEST_INTERVAL);
  }

  // 等待指定时间
  private static sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // 等待请求间隔
  private static async waitForRequestInterval(): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestTime;
    const minInterval = this.getRandomDelay();
    
    if (elapsed < minInterval) {
      const waitTime = minInterval - elapsed;
      console.log(`[Monitor] 等待 ${Math.round(waitTime / 1000)} 秒后继续...`);
      await this.sleep(waitTime);
    }
    
    this.lastRequestTime = Date.now();
  }

  static async calculateMonitorInterval(fakeid: string): Promise<number | null> {
    const { data: articles, error } = await supabase
      .from('articles')
      .select('create_time')
      .eq('fakeid', fakeid)
      .eq('is_deleted', false)
      .order('create_time', { ascending: false })
      .limit(2);

    if (error || !articles || articles.length < 2) {
      console.log(`[Monitor] 公众号 ${fakeid} 文章数量不足，无法计算间隔`);
      return null;
    }

    const time1 = new Date(articles[0].create_time!).getTime();
    const time2 = new Date(articles[1].create_time!).getTime();
    
    const diffMs = Math.abs(time1 - time2);
    const diffMinutes = Math.floor(diffMs / (1000 * 60));
    
    const interval = Math.max(
      this.MIN_INTERVAL,
      Math.min(this.MAX_INTERVAL, Math.floor(diffMinutes / 2))
    );

    console.log(`[Monitor] 公众号 ${fakeid} 最新两篇文章间隔 ${diffMinutes} 分钟，计算监听间隔: ${interval} 分钟`);
    
    return interval;
  }

  static async getEnabledAccounts(): Promise<MonitorConfig[]> {
    const { data: accounts, error } = await supabase
      .from('official_accounts')
      .select('fakeid, nickname, monitor_interval, last_monitored_at')
      .eq('monitor_enabled', true);

    if (error) {
      console.error('[Monitor] 获取监听账号失败:', error);
      return [];
    }

    return (accounts || []).map(acc => ({
      fakeid: acc.fakeid,
      nickname: acc.nickname,
      monitorInterval: acc.monitor_interval,
      lastMonitoredAt: acc.last_monitored_at,
    }));
  }

  static async shouldMonitor(config: MonitorConfig): Promise<boolean> {
    // 检查是否在夜间时段（1:00-6:00），夜间不刷新
    const now = new Date();
    const hour = now.getHours();
    if (hour >= 1 && hour < 6) {
      console.log(`[Monitor] 当前时间 ${hour}:00，夜间时段（1:00-6:00），跳过监听`);
      return false;
    }

    if (!config.lastMonitoredAt) {
      return true;
    }

    const lastMonitored = new Date(config.lastMonitoredAt).getTime();
    const nowTime = Date.now();
    const elapsed = (nowTime - lastMonitored) / (1000 * 60);

    const interval = config.monitorInterval || this.MIN_INTERVAL;

    return elapsed >= interval;
  }

  static async syncAccount(fakeid: string): Promise<{ success: boolean; error?: string }> {
    try {
      // 等待请求间隔
      await this.waitForRequestInterval();
      
      console.log(`[Monitor] 开始同步公众号: ${fakeid}`);
      
      const baseUrl = process.env.NODE_ENV === 'production' 
        ? 'http://localhost:5000' 
        : (process.env.APP_BASE_URL || 'http://localhost:5000');
      
      const response = await fetch(`${baseUrl}/api/accounts/${fakeid}/sync-first-page`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.text();
        console.error(`[Monitor] 同步失败: ${error}`);
        return { success: false, error };
      }

      const result = await response.json();
      console.log(`[Monitor] 同步成功: ${fakeid}, 结果:`, result);
      
      return { success: true };
    } catch (error) {
      console.error(`[Monitor] 同步异常: ${error}`);
      return { success: false, error: String(error) };
    }
  }

  static async updateLastMonitored(fakeid: string): Promise<void> {
    const { error } = await supabase
      .from('official_accounts')
      .update({ last_monitored_at: new Date().toISOString() })
      .eq('fakeid', fakeid);

    if (error) {
      console.error(`[Monitor] 更新监听时间失败: ${error}`);
    }
  }

  static async runMonitorScan(): Promise<void> {
    console.log('[Monitor] 开始扫描监听账号...');
    
    const accounts = await this.getEnabledAccounts();
    console.log(`[Monitor] 找到 ${accounts.length} 个监听账号`);

    // 筛选需要监听的账号
    const accountsToMonitor: MonitorConfig[] = [];
    for (const account of accounts) {
      const shouldMonitor = await this.shouldMonitor(account);
      if (shouldMonitor) {
        accountsToMonitor.push(account);
      } else {
        console.log(`[Monitor] 跳过公众号 ${account.nickname} (${account.fakeid})，未到监听时间`);
      }
    }

    if (accountsToMonitor.length === 0) {
      console.log('[Monitor] 没有需要监听的公众号');
      return;
    }

    // 按最久未监听排序，每轮最多处理 MAX_PER_SCAN 个；
    // 剩下的等下一轮，避免恢复后所有账号挤在同一轮里打满频率限制
    accountsToMonitor.sort((a, b) => {
      const timeA = a.lastMonitoredAt ? new Date(a.lastMonitoredAt).getTime() : 0;
      const timeB = b.lastMonitoredAt ? new Date(b.lastMonitoredAt).getTime() : 0;
      return timeA - timeB;
    });
    const skippedCount = Math.max(0, accountsToMonitor.length - this.MAX_PER_SCAN);
    const scanBatch = accountsToMonitor.slice(0, this.MAX_PER_SCAN);
    if (skippedCount > 0) {
      console.log(`[Monitor] ${accountsToMonitor.length} 个公众号到期，本轮只处理最久未监听的 ${scanBatch.length} 个，其余 ${skippedCount} 个顺延到后续轮次`);
    }

    console.log(`[Monitor] 需要监听 ${scanBatch.length} 个公众号，开始并发处理（最多 ${this.MAX_CONCURRENT} 个并发）...`);

    // 使用并发控制处理
    const results: { account: MonitorConfig; success: boolean; error?: string }[] = [];
    
    for (let i = 0; i < scanBatch.length; i += this.MAX_CONCURRENT) {
      const batch = scanBatch.slice(i, i + this.MAX_CONCURRENT);
      console.log(`[Monitor] 处理第 ${Math.floor(i / this.MAX_CONCURRENT) + 1} 批，共 ${batch.length} 个公众号`);
      
      // 并发处理这一批公众号
      const batchResults = await Promise.all(
        batch.map(async (account) => {
          console.log(`[Monitor] 开始监听公众号 ${account.nickname} (${account.fakeid})`);
          
          const result = await this.syncAccount(account.fakeid);
          
          if (result.success) {
            await this.updateLastMonitored(account.fakeid);
            console.log(`[Monitor] 公众号 ${account.nickname} 监听完成`);
          } else {
            console.error(`[Monitor] 公众号 ${account.nickname} 监听失败: ${result.error}`);
          }

          return { account, ...result };
        })
      );

      results.push(...batchResults);

      // 批次之间增加延迟，避免触发风控
      if (i + this.MAX_CONCURRENT < scanBatch.length) {
        const delay = this.getRandomDelay();
        console.log(`[Monitor] 批次处理完成，等待 ${Math.round(delay / 1000)} 秒后处理下一批...`);
        await this.sleep(delay);
      }
    }

    // 统计结果
    const successCount = results.filter(r => r.success).length;
    const failCount = results.filter(r => !r.success).length;
    
    console.log(`[Monitor] 扫描完成: 成功 ${successCount} 个，失败 ${failCount} 个`);
    
    if (failCount > 0) {
      console.log('[Monitor] 失败的公众号:');
      results.filter(r => !r.success).forEach(r => {
        console.log(`  - ${r.account.nickname}: ${r.error}`);
      });
    }
  }
}
