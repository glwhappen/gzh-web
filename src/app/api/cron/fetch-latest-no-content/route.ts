import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { claimArticleContent, completeArticleContent } from '@/lib/article-content-cron-db';
import { shouldSkipWechatWork } from '@/lib/wechat-circuit-breaker';
import { parsePublicUrl, PublicFetchError } from '@/lib/wechat-public-fetch';
import {
  AntiCrawlError, ArticleDeletedError, fetchArticleContent, fetchPublicWechatArticle,
} from '@/app/api/articles/[appmsgid]/fetch-content';

function isAuthorized(request: Request): boolean {
  const token = process.env.GZH_CRON_TOKEN;
  const supplied = request.headers.get('x-gzh-cron-token');
  if (!token || !supplied) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(token), digest(supplied));
}

function failureMessage(error: unknown): string {
  if (error instanceof PublicFetchError || error instanceof AntiCrawlError || error instanceof ArticleDeletedError) {
    return error.message;
  }
  if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) return '正文请求超时';
  return '正文请求失败';
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ success: false, error: '未授权' }, { status: 401 });

  try {
    let article = process.env.WX_OFFICIAL_INGEST_TOKEN ? await claimArticleContent(true) : null;
    if (!article && process.env.GZH_LEGACY_ARTICLE_CONTENT_ENABLED !== 'false'
      && !(await shouldSkipWechatWork('ArticleContent'))) {
      article = await claimArticleContent(false);
    }
    if (!article) return NextResponse.json({ success: true, result: { status: 'idle' } });

    let content: string | null = null;
    let errorMessage: string | null = null;
    try {
      const link = article.link && parsePublicUrl(article.link);
      if (!link || !['http:', 'https:'].includes(link.protocol) || link.hostname !== 'mp.weixin.qq.com'
        || link.username || link.password || link.port) throw new PublicFetchError('无效的微信文章链接');
      const fetched = article.push
        ? await fetchPublicWechatArticle(link.href)
        : await fetchArticleContent(link.href, 0, true);
      content = fetched.content || null;
      if (!content) errorMessage = '文章内容为空';
    } catch (error) {
      errorMessage = failureMessage(error);
    }

    const saved = await completeArticleContent(article, content, errorMessage);
    if (!saved) return NextResponse.json({ success: true, result: { status: 'skipped', appmsgid: article.appmsgid } });

    return NextResponse.json({
      success: true,
      result: { status: content ? 'fetched' : 'failed', appmsgid: article.appmsgid, ...(errorMessage && { error: errorMessage }) },
    });
  } catch (error) {
    console.error('[ArticleContent] 队列读取或写入失败:', error);
    return NextResponse.json({ success: false, error: '正文队列处理失败' }, { status: 500 });
  }
}
