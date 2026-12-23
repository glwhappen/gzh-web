import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';
import { fetchArticleContent, ArticleDeletedError, AntiCrawlError } from '../fetch-content';
import { isWxPushArticleId } from '@/lib/wechat-public-fetch';

interface RouteParams {
  params: Promise<{ appmsgid: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { appmsgid } = await params;

    if (!appmsgid) {
      return NextResponse.json({ error: '缺少文章ID' }, { status: 400 });
    }

    const supabaseClient = supabase;

    // 获取文章信息
    const { data: article, error: articleError } = await supabaseClient
      .from('articles')
      .select('id, link, appmsgid')
      .eq('appmsgid', appmsgid)
      .single();

    if (articleError || !article) {
      return NextResponse.json({ error: '文章不存在' }, { status: 404 });
    }
    if (isWxPushArticleId(article.appmsgid)) {
      return NextResponse.json({ error: '推送文章正文由后台队列抓取' }, { status: 409 });
    }

    if (!article.link) {
      return NextResponse.json({ error: '文章链接不存在' }, { status: 400 });
    }

    // 重新爬取文章内容
    const result = await fetchArticleContent(article.link);

    if (!result || !result.content) {
      return NextResponse.json({ error: '重新拉取内容失败' }, { status: 500 });
    }

    const { content, metadata } = result;

    // 更新数据库（content 只存纯 HTML，metadata 存到独立字段）
    const updateData: Record<string, unknown> = { 
      content, 
      content_fetched_at: new Date().toISOString(),
      content_fetching: false,
      // 存储完整的 metadata JSONB
      metadata: {
        author: metadata.author || null,
        digest: metadata.digest || null,
        cover: metadata.cover || null,
        copyrightStat: metadata.copyrightStat ?? null,
        sourceUrl: metadata.sourceUrl || null,
      }
    };
    
    // 如果有作者名称，也更新 author_name 字段（便于查询）
    if (metadata.author) {
      updateData.author_name = metadata.author;
    }
    // 如果有摘要且数据库中没有，也更新 digest 字段
    if (metadata.digest) {
      updateData.digest = metadata.digest;
    }

    const { error: updateError } = await supabaseClient
      .from('articles')
      .update(updateData)
      .eq('appmsgid', appmsgid);

    if (updateError) {
      console.error('更新文章内容失败:', updateError);
      return NextResponse.json({ error: '保存内容失败' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: '重新拉取成功',
      content,
      hasContent: !!content,
      metadata,
    });
  } catch (error) {
    console.error('重新拉取文章内容失败:', error);
    
    // 处理文章已失效的情况
    if (error instanceof ArticleDeletedError) {
      // 标记文章为已删除
      const { appmsgid } = await params;
      await supabase
        .from('articles')
        .update({ 
          is_deleted: true, 
          content_fetch_failed_at: new Date().toISOString() 
        })
        .eq('appmsgid', appmsgid);
      
      return NextResponse.json({ 
        error: '文章已失效或被删除',
        deleted: true 
      }, { status: 410 });
    }
    
    // 处理反爬机制
    if (error instanceof AntiCrawlError) {
      return NextResponse.json({ 
        error: '遇到微信反爬机制，请稍后重试' 
      }, { status: 429 });
    }
    
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '服务器错误' },
      { status: 500 }
    );
  }
}
