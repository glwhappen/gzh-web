import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';

/**
 * 批量获取文章内容 API
 * POST /api/admin/batch-fetch-content
 * Body: { count?: number } // 下载数量，默认 50
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const count = Math.min(body.count || 50, 100); // 最多 100 篇

    // 获取没有内容的文章
    const { data: articles, error: fetchError } = await supabase
      .from('articles')
      .select('appmsgid, title, link')
      .or('content.is.null,content.eq.')
      .not('link', 'is', null)
      .limit(count);

    if (fetchError) {
      return NextResponse.json(
        { success: false, error: fetchError.message },
        { status: 500 }
      );
    }

    if (!articles || articles.length === 0) {
      return NextResponse.json({
        success: true,
        message: '没有需要下载的文章',
        results: {
          total: 0,
          success: 0,
          failed: 0,
          errors: []
        }
      });
    }

    const results = {
      total: articles.length,
      success: 0,
      failed: 0,
      errors: [] as Array<{ appmsgid: string; title: string; error: string }>
    };

    // 逐个爬取文章内容
    for (const article of articles) {
      try {
        // 检查链接是否有效
        if (!article.link || !article.link.includes('mp.weixin.qq.com')) {
          results.failed++;
          results.errors.push({
            appmsgid: article.appmsgid,
            title: article.title,
            error: '无效的微信文章链接'
          });
          continue;
        }

        // 爬取文章内容
        const content = await fetchArticleContent(article.link);

        if (content) {
          // 清理非正文元素，然后替换图片链接为代理链接
          const cleanedContent = cleanArticleContent(content);
          const processedContent = processImageUrls(cleanedContent);

          // 保存到数据库
          const { error: updateError } = await supabase
            .from('articles')
            .update({
              content: processedContent,
              content_fetched_at: new Date().toISOString(),
              content_fetching: false
            })
            .eq('appmsgid', article.appmsgid);

          if (updateError) {
            results.failed++;
            results.errors.push({
              appmsgid: article.appmsgid,
              title: article.title,
              error: updateError.message
            });
          } else {
            results.success++;
          }
        } else {
          results.failed++;
          results.errors.push({
            appmsgid: article.appmsgid,
            title: article.title,
            error: '无法获取文章内容'
          });
        }

        // 添加延迟，避免请求过快
        await new Promise(resolve => setTimeout(resolve, 500));

      } catch (error) {
        results.failed++;
        results.errors.push({
          appmsgid: article.appmsgid,
          title: article.title,
          error: error instanceof Error ? error.message : '未知错误'
        });
      }
    }

    // 获取最新统计
    const { data: stats } = await supabase
      .rpc('get_article_content_stats')
      .single();

    return NextResponse.json({
      success: true,
      message: `成功下载 ${results.success}/${results.total} 篇文章内容`,
      results,
      stats: stats || {
        total: 0,
        with_content: 0,
        without_content: 0
      }
    });

  } catch (error) {
    console.error('Batch fetch content error:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    );
  }
}

/**
 * 爬取微信文章内容
 */
async function fetchArticleContent(link: string): Promise<string | null> {
  try {
    const userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.34(0x16082222) NetType/WIFI Language/zh_CN';

    const response = await fetch(link, {
      headers: { 'User-Agent': userAgent },
      signal: AbortSignal.timeout(15000) // 15秒超时
    });

    if (!response.ok) {
      return null;
    }

    const html = await response.text();

    // 检查是否有环境异常
    if (html.includes('环境异常') || html.includes('需要验证')) {
      return null;
    }

    // 提取正文内容 - 多种匹配方式
    // 方式1: id="js_content"
    let contentMatch = html.match(/id="js_content"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/);
    if (contentMatch) {
      return contentMatch[1];
    }

    // 方式2: class="rich_media_content" (更宽松的匹配)
    contentMatch = html.match(/class="rich_media_content[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/);
    if (contentMatch) {
      return contentMatch[1];
    }

    // 方式3: 找到 js_content 后提取到下一个 </div></div>
    const jsContentIdx = html.indexOf('id="js_content"');
    if (jsContentIdx > -1) {
      const startIdx = html.indexOf('>', jsContentIdx) + 1;
      if (startIdx > 0) {
        // 找到匹配的结束标签
        let depth = 1;
        let endIdx = startIdx;
        for (let i = startIdx; i < html.length && depth > 0; i++) {
          if (html.substring(i, i + 5) === '<div ') {
            depth++;
          } else if (html.substring(i, i + 6) === '</div>') {
            depth--;
            if (depth === 0) {
              endIdx = i;
              break;
            }
          }
        }
        if (endIdx > startIdx) {
          return html.substring(startIdx, endIdx);
        }
      }
    }

    return null;

  } catch (error) {
    console.error('Fetch article content error:', error);
    return null;
  }
}

/**
 * 清理文章内容中的非正文元素（滑动提示、弹窗等）
 */
function cleanArticleContent(content: string): string {
  // 移除滑动提示
  let cleaned = content
    // 移除滑动提示文字
    .replace(/<span class="wx_stream_article_slide_tip_text"[^>]*>[^<]*<\/span>/gi, '')
    // 移除滑动提示容器
    .replace(/<div class="wx_stream_article_slide_tip"[^>]*>[\s\S]*?<\/div>/gi, '')
    // 移除微信弹窗
    .replace(/<div class="weui-dialog[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '')
    // 移除微信遮罩
    .replace(/<div class="weui-mask[^"]*"[^>]*><\/div>/gi, '')
    // 移除网络提示
    .replace(/<div class="wx_network_msg_wrp"[^>]*>[\s\S]*?<\/div>/gi, '')
    // 移除其他 wx_stream 相关元素
    .replace(/<div class="wx_stream_[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '')
    // 移除空的 div 标签
    .replace(/<div[^>]*>\s*<\/div>/gi, '')
    // 移除多余的空白
    .replace(/\s+$/gm, '');
  
  return cleaned;
}

/**
 * 处理图片链接，转换为代理链接
 */
function processImageUrls(content: string): string {
  // 微信图片域名列表
  const wechatDomains = [
    'mmbiz.qpic.cn',
    'wx.qlogo.cn',
    'mmecoa.qpic.cn',
    'mme.qpic.cn',
    'mmbiz.qlogo.cn'
  ];

  // 匹配 src 和 data-src 属性
  const srcPattern = /((?:src|data-src)=["'])(https?:\/\/([^"'>\s]+))(["'])/gi;

  return content.replace(srcPattern, (match, prefix, url, domain, suffix) => {
    // 检查是否是微信图片域名
    const isWechatImage = wechatDomains.some(d => domain.includes(d));

    if (isWechatImage) {
      // 清理 HTML 实体
      const cleanUrl = url.replace(/&amp;/g, '&');
      // URL 编码
      const encodedUrl = encodeURIComponent(cleanUrl);
      return `${prefix}/api/image-proxy?url=${encodedUrl}${suffix}`;
    }

    return match;
  });
}
