import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { fetchArticleContent, AntiCrawlError, ArticleDeletedError } from '@/app/api/articles/[appmsgid]/fetch-content';

export async function POST(request: NextRequest) {
  const supabase = getSupabaseClient();
  
  try {
    const body = await request.json();
    const { fakeid, keyword, startDate, endDate, limit = 10 } = body;

    let query = supabase
      .from('articles')
      .select('appmsgid, title, link, fakeid')
      .eq('is_deleted', false)
      .or('content.is.null,content.eq.""');

    if (fakeid && fakeid !== 'all') {
      const fakeids = fakeid.split(',').map((id: string) => id.trim()).filter((id: string) => id);
      if (fakeids.length === 1) {
        query = query.eq('fakeid', fakeids[0]);
      } else if (fakeids.length > 1) {
        query = query.in('fakeid', fakeids);
      }
    }

    if (keyword) {
      query = query.or(`title.ilike.%${keyword}%,digest.ilike.%${keyword}%`);
    }

    if (startDate) {
      query = query.gte('create_time', startDate);
    }

    if (endDate) {
      const endDateTime = new Date(endDate);
      endDateTime.setHours(23, 59, 59, 999);
      query = query.lte('create_time', endDateTime.toISOString());
    }

    query = query
      .order('create_time', { ascending: false })
      .limit(limit);

    const { data: articles, error } = await query;

    if (error) {
      console.error('查询无内容文章失败:', error);
      return NextResponse.json({
        success: false,
        error: '查询失败',
      }, { status: 500 });
    }

    if (!articles || articles.length === 0) {
      return NextResponse.json({
        success: true,
        message: '没有需要拉取的文章',
        fetched: 0,
        failed: 0,
      });
    }

    let fetched = 0;
    let failed = 0;

    for (const article of articles) {
      try {
        console.log(`[AI洞察] 拉取文章: ${article.title}`);
        
        const result = await fetchArticleContent(article.link, 0, true);
        
        if (result.content) {
          const { error: updateError } = await supabase
            .from('articles')
            .update({
              content: result.content,
              author_name: result.metadata.author,
              digest: result.metadata.digest,
              cover: result.metadata.cover,
              copyright_stat: result.metadata.copyrightStat,
              source_url: result.metadata.sourceUrl,
              content_fetched_at: new Date().toISOString(),
            })
            .eq('appmsgid', article.appmsgid);

          if (updateError) {
            failed++;
            console.error(`[AI洞察] 更新文章失败: ${article.title}`, updateError);
          } else {
            fetched++;
            console.log(`[AI洞察] 文章拉取成功: ${article.title}`);
          }
        } else {
          failed++;
          console.log(`[AI洞察] 文章内容为空: ${article.title}`);
        }

        await new Promise(resolve => setTimeout(resolve, 10000));

      } catch (error) {
        failed++;
        if (error instanceof AntiCrawlError) {
          console.error(`[AI洞察] 文章拉取失败（反爬）: ${article.title}`);
        } else if (error instanceof ArticleDeletedError) {
          console.error(`[AI洞察] 文章拉取失败（已删除）: ${article.title}`);
        } else {
          console.error(`[AI洞察] 文章拉取异常: ${article.title}`, error);
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: `拉取完成：成功 ${fetched} 篇，失败 ${failed} 篇`,
      fetched,
      failed,
    });

  } catch (error) {
    console.error('[AI洞察] 拉取文章异常:', error);
    return NextResponse.json({
      success: false,
      error: '服务器错误',
    }, { status: 500 });
  }
}
