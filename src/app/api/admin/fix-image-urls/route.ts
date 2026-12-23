import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

/**
 * 修复已缓存文章的图片链接，改为代理链接
 * POST /api/admin/fix-image-urls
 */
export async function POST(request: NextRequest) {
  const client = getSupabaseClient();
  
  try {
    // 获取所有有内容但没有代理链接的文章
    const { data: articles, error } = await client
      .from('articles')
      .select('id, appmsgid, title, content')
      .not('content', 'is', null)
      .not('content', 'eq', '');
    
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
    
    const wechatDomains = [
      'mmbiz.qpic.cn',
      'wx.qlogo.cn',
      'mmecoa.qpic.cn',
      'mme.qpic.cn',
      'mmbiz.qlogo.cn',
    ];
    
    let updatedCount = 0;
    const updatedArticles: string[] = [];
    
    for (const article of articles || []) {
      if (!article.content) continue;
      
      let content = article.content;
      let modified = false;
      
      // 匹配 src="https://..." 或 src="http://..."
      content = content.replace(/src="(https?:\/\/[^"]+)"/g, (match: string, url: string) => {
        const isWechatImage = wechatDomains.some(domain => url.includes(domain));
        if (isWechatImage) {
          modified = true;
          // 清理HTML实体
          const cleanUrl = url.replace(/&amp;/g, '&');
          // 编码URL
          const encodedUrl = encodeURIComponent(cleanUrl);
          return `src="/api/image-proxy?url=${encodedUrl}"`;
        }
        return match;
      });
      
      // 也处理 data-src 属性
      content = content.replace(/data-src="(https?:\/\/[^"]+)"/g, (match: string, url: string) => {
        const isWechatImage = wechatDomains.some(domain => url.includes(domain));
        if (isWechatImage) {
          modified = true;
          const cleanUrl = url.replace(/&amp;/g, '&');
          const encodedUrl = encodeURIComponent(cleanUrl);
          return `data-src="/api/image-proxy?url=${encodedUrl}"`;
        }
        return match;
      });
      
      if (modified) {
        // 更新数据库
        const { error: updateError } = await client
          .from('articles')
          .update({ content })
          .eq('id', article.id);
        
        if (!updateError) {
          updatedCount++;
          updatedArticles.push(article.title || article.appmsgid);
        }
      }
    }
    
    return NextResponse.json({
      success: true,
      total: articles?.length || 0,
      updated: updatedCount,
      articles: updatedArticles.slice(0, 20), // 只返回前20个
    });
  } catch (error) {
    console.error('修复图片链接失败:', error);
    return NextResponse.json({
      success: false,
      error: String(error),
    }, { status: 500 });
  }
}
