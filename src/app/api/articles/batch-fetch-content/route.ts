import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';
import { isWxPushArticleId } from '@/lib/wechat-public-fetch';
import { fetchArticleContent as fetchArticleContentWithProxy, AntiCrawlError, ArticleDeletedError } from '../[appmsgid]/fetch-content';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { appmsgids } = body;

    if (!appmsgids || !Array.isArray(appmsgids) || appmsgids.length === 0) {
      return NextResponse.json(
        { success: false, error: '请提供文章ID列表' },
        { status: 400 }
      );
    }

    if (appmsgids.length > 50) {
      return NextResponse.json(
        { success: false, error: '一次最多拉取50篇文章' },
        { status: 400 }
      );
    }

    const results = {
      total: appmsgids.length,
      success: 0,
      failed: 0,
      skipped: 0,
      successAppmsgids: [] as string[],
      errors: [] as Array<{ appmsgid: string; error: string }>
    };

    for (const appmsgid of appmsgids) {
      try {
        const { data: article, error: fetchError } = await supabase
          .from('articles')
          .select('appmsgid, title, link, content')
          .eq('appmsgid', appmsgid)
          .single();

        if (fetchError || !article) {
          results.failed++;
          results.errors.push({
            appmsgid,
            error: '文章不存在'
          });
          continue;
        }

        if (article.content || isWxPushArticleId(article.appmsgid)) {
          results.skipped++;
          continue;
        }

        if (!article.link || !article.link.includes('mp.weixin.qq.com')) {
          results.failed++;
          results.errors.push({
            appmsgid,
            error: '无效的微信文章链接'
          });
          continue;
        }

        // 使用带代理重试的拉取函数（强制使用代理）
        const result = await fetchArticleContentWithProxy(article.link, 0, true);

        if (result.content) {
          const { error: updateError } = await supabase
            .from('articles')
            .update({
              content: result.content,
              content_fetched_at: new Date().toISOString()
            })
            .eq('appmsgid', appmsgid);

          if (updateError) {
            results.failed++;
            results.errors.push({
              appmsgid,
              error: updateError.message
            });
          } else {
            results.success++;
            results.successAppmsgids.push(appmsgid);
          }
        } else {
          results.failed++;
          results.errors.push({
            appmsgid,
            error: '无法获取文章内容'
          });
        }

        // 添加延迟，避免请求过快
        await new Promise(resolve => setTimeout(resolve, 500));

      } catch (error) {
        results.failed++;
        
        let errorMessage = '未知错误';
        if (error instanceof AntiCrawlError) {
          errorMessage = '遇到反爬机制，已尝试多个代理仍失败';
        } else if (error instanceof ArticleDeletedError) {
          errorMessage = '文章已失效或被删除';
        } else if (error instanceof Error) {
          errorMessage = error.message;
        }
        
        results.errors.push({
          appmsgid,
          error: errorMessage
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: `成功拉取 ${results.success} 篇，跳过 ${results.skipped} 篇（已有内容或由后台队列抓取），失败 ${results.failed} 篇`,
      results
    });

  } catch (error) {
    console.error('Batch fetch page content error:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    );
  }
}
