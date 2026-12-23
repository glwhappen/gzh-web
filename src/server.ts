import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import cron from 'node-cron';
import { MonitorService } from './lib/monitor-service';
import { AutoEnrichService } from './lib/auto-enrich-service';
import { shouldSkipWechatWork } from './lib/wechat-circuit-breaker';
import { cancelStaleTasks } from './lib/task-manager';

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOSTNAME || '0.0.0.0';
const port = parseInt(process.env.PORT || '5000', 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
let articleFetchRunning = false;

app.prepare().then(() => {
  const server = createServer(async (req, res) => {
    try {
      const parsedUrl = parse(req.url!, true);
      await handle(req, res, parsedUrl);
    } catch (err) {
      console.error('Error occurred handling', req.url, err);
      res.statusCode = 500;
      res.end('Internal server error');
    }
  });
  server.once('error', err => {
    console.error(err);
    process.exit(1);
  });
  server.listen(port, () => {
    console.log(
      `> Server listening at http://${hostname}:${port} as ${
        dev ? 'development' : 'production'
      }`,
    );
    
    console.log('[ArticleSync] 启动无文章公众号补全任务，每3分钟同步一个第一页');
    cron.schedule('*/3 * * * *', async () => {
      console.log('[ArticleSync] 定时任务触发:', new Date().toISOString());
      try {
        if (await shouldSkipWechatWork('ArticleSync')) return;
        const response = await fetch(`http://127.0.0.1:${port}/api/cron/sync-random-account`);
        const data = await response.json().catch(() => null);
        console.log('[ArticleSync] 定时任务结果:', data || response.status);
      } catch (error) {
        console.error('[ArticleSync] 定时任务执行失败:', error);
      }
    });

    console.log('[Monitor] 启动监听定时任务，每半小时扫描一次');
    cron.schedule('*/30 * * * *', async () => {
      console.log('[Monitor] 定时任务触发:', new Date().toISOString());
      try {
        if (await shouldSkipWechatWork('Monitor+AutoEnrich')) return;
        await MonitorService.runMonitorScan();
        
        console.log('[AutoEnrich] 开始自动扩充流程...');
        await AutoEnrichService.runAutoEnrich();
      } catch (error) {
        console.error('[Monitor] 定时任务执行失败:', error);
      }
    });

    console.log('[TaskQueue] 启动过期任务清理，每天凌晨 4 点执行');
    cron.schedule('0 4 * * *', async () => {
      try {
        await cancelStaleTasks(7);
      } catch (error) {
        console.error('[TaskQueue] 过期任务清理失败:', error);
      }
    });

    const articleCronToken = process.env.GZH_CRON_TOKEN;
    if (!articleCronToken) {
      console.warn('[ArticleContent] 未设置 GZH_CRON_TOKEN，跳过正文补全定时任务');
      return;
    }
    console.log('[ArticleContent] 启动定时补全任务，每1分钟抓取1篇待补全文章');
    cron.schedule('* * * * *', async () => {
      if (articleFetchRunning) {
        console.log('[ArticleContent] 上一轮仍在执行，跳过本轮');
        return;
      }

      articleFetchRunning = true;
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/cron/fetch-latest-no-content`, {
          method: 'POST',
          headers: { 'x-gzh-cron-token': articleCronToken },
          redirect: 'error',
          signal: AbortSignal.timeout(240_000),
        });
        const data = await response.json().catch(() => null);

        const taskSuccess = response.ok && data?.success === true;
        if (!taskSuccess) {
          console.error('[ArticleContent] 正文队列处理失败:', data || response.status);
        } else if (data?.result?.status !== 'idle') {
          console.log('[ArticleContent] 抓取结果:', data?.result || data);
        }
      } catch (error) {
        console.error('[ArticleContent] 定时任务异常:', error);
      } finally {
        articleFetchRunning = false;
      }
    });
  });
});
