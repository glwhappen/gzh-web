import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';
import { fetchArticleContent } from './fetch-content';
import { isAdminRequest, requireAdmin } from '@/lib/admin-auth';
import { getAuthUser } from '@/lib/auth';
import { ARTICLE_CONTENT_RETRY_AFTER_MS, isWxPushArticleId } from '@/lib/wechat-public-fetch';

interface RouteParams {
  params: Promise<{ appmsgid: string }>;
}

// 内存缓存：正在爬取的文章
const fetchingArticles = new Set<string>();
// 内存缓存：爬取失败的文章
const failedArticles = new Map<string, string>();

// 获取文章信息
export async function GET(
  request: NextRequest,
  { params }: RouteParams
) {
  try {
    const { appmsgid } = await params;
    const { searchParams } = new URL(request.url);
    const withContent = searchParams.get('withContent') === 'true';

    if (!appmsgid) {
      return NextResponse.json({ error: '缺少文章ID' }, { status: 400 });
    }

    // 获取文章信息
    const { data: article, error: articleError } = await supabase
      .from('articles')
      .select(`
        id,
        appmsgid,
        fakeid,
        title,
        cover,
        link,
        digest,
        create_time,
        author_name,
        is_deleted,
        read_count,
        like_count,
        position,
        content,
        content_fetched_at,
        content_fetch_failed_at,
        content_fetch_lease_until
      `)
      .eq('appmsgid', appmsgid)
      .single();

    if (articleError || !article) {
      return NextResponse.json({ error: '文章不存在' }, { status: 404 });
    }

    // 获取公众号信息
    const { data: officialAccount } = await supabase
      .from('official_accounts')
      .select('nickname, alias, round_head_img')
      .eq('fakeid', article.fakeid)
      .single();

    const currentUser = getAuthUser(request);
    let userEdit: { content: string; updated_at: string } | null = null;
    if (currentUser) {
      const { data } = await supabase
        .from('user_article_edits')
        .select('content, updated_at')
        .eq('user_id', currentUser.id)
        .eq('appmsgid', appmsgid)
        .maybeSingle();
      userEdit = data || null;
    }

    const effectiveContent = userEdit?.content || article.content;
    const hasContent = !!effectiveContent;

    // 解析 content 字段（可能是 JSON 格式 {content, metadata}）
    let parsedContent = effectiveContent;
    if (effectiveContent) {
      try {
        const parsed = JSON.parse(effectiveContent);
        if (parsed && typeof parsed === 'object' && parsed.content) {
          parsedContent = parsed.content;
        }
      } catch {
        // 不是 JSON，直接使用原值
      }
    }

    // 判断爬取状态
    const isPushArticle = isWxPushArticleId(appmsgid);
    const { content_fetch_failed_at: failedAt, content_fetch_lease_until: leaseUntil, ...publicArticle } = article;
    const now = Date.now();
    const hasActiveLease = Boolean(leaseUntil && Date.parse(leaseUntil) > now);
    const inRetryDelay = Boolean(failedAt && Date.parse(failedAt) + ARTICLE_CONTENT_RETRY_AFTER_MS > now);
    const pushStatus = hasContent ? 'ready' : article.is_deleted ? 'unavailable'
      : hasActiveLease ? 'fetching' : inRetryDelay ? 'retry_wait' : 'pending';
    const isFetching = fetchingArticles.has(appmsgid);
    const fetchFailed = isPushArticle ? pushStatus === 'retry_wait' : failedArticles.has(appmsgid);
    const fetchError = isPushArticle
      ? (fetchFailed ? '正文暂未获取，系统稍后重试' : undefined)
      : failedArticles.get(appmsgid);

    // 如果请求内容但没有内容，且没有正在爬取，且没有失败过，触发爬取
    if (!isPushArticle && withContent && !hasContent && !isFetching && !fetchFailed && article.link) {
      fetchingArticles.add(appmsgid);
      
      // 异步爬取，不阻塞响应
      fetchArticleContent(article.link).then(async (result) => {
        if (result.content) {
          await supabase
            .from('articles')
            .update({ 
              content: result.content,
              content_fetched_at: new Date().toISOString()
            })
            .eq('appmsgid', appmsgid);
        }
      }).catch((error) => {
        console.error('爬取文章内容失败:', error);
        // 记录失败，5分钟后重试
        failedArticles.set(appmsgid, error instanceof Error ? error.message : '爬取失败');
        setTimeout(() => {
          failedArticles.delete(appmsgid);
        }, 5 * 60 * 1000);
      }).finally(() => {
        fetchingArticles.delete(appmsgid);
      });
    }

    return NextResponse.json({
      article: {
        ...publicArticle,
        content: withContent ? parsedContent : null,
        official_accounts: officialAccount || null,
        userEdit: userEdit ? {
          hasEdit: true,
          updatedAt: userEdit.updated_at,
        } : {
          hasEdit: false,
          updatedAt: null,
        },
      },
      hasContent,
      isFetching: isPushArticle
        ? pushStatus === 'fetching' || (pushStatus === 'pending' && Boolean(process.env.WX_OFFICIAL_INGEST_TOKEN && process.env.GZH_CRON_TOKEN))
        : !hasContent && !fetchFailed && (fetchingArticles.has(appmsgid) || !article.content_fetched_at),
      ...(isPushArticle && { contentFetchStatus: pushStatus, contentFetchFailedAt: failedAt }),
      fetchFailed,
      fetchError,
    });
  } catch (error) {
    console.error('获取文章信息失败:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '服务器错误' },
      { status: 500 }
    );
  }
}

// 更新文章内容
export async function PATCH(
  request: NextRequest,
  { params }: RouteParams
) {
  try {
    const { appmsgid } = await params;
    const body = await request.json();

    if (!appmsgid) {
      return NextResponse.json(
        { success: false, error: '缺少文章 ID' },
        { status: 400 }
      );
    }

    const { content } = body;

    if (content === undefined) {
      return NextResponse.json(
        { success: false, error: '缺少内容' },
        { status: 400 }
      );
    }

    const saveGlobal = body.scope === 'global';
    if (saveGlobal) {
      const unauthorized = requireAdmin(request);
      if (unauthorized) {
        return unauthorized;
      }
    }

    if (saveGlobal) {
      const { error } = await supabase
        .from('articles')
        .update({ content })
        .eq('appmsgid', appmsgid);

      if (error) {
        console.error('更新文章失败:', error);
        return NextResponse.json(
          { success: false, error: '更新失败' },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true, scope: 'global' });
    }

    const user = getAuthUser(request);
    if (!user && !isAdminRequest(request)) {
      return NextResponse.json(
        { success: false, error: '请先登录后再保存个人编辑' },
        { status: 401 }
      );
    }

    // 管理员直接编辑但未指定全局保存时，也落到自己的普通账号副本；避免误改全局内容。
    if (!user) {
      return NextResponse.json(
        { success: false, error: '管理员如需改全局内容，请使用 scope=global；个人编辑需要先用统一账号登录' },
        { status: 401 }
      );
    }

    const now = new Date().toISOString();
    const { error } = await supabase
      .from('user_article_edits')
      .upsert({
        user_id: user.id,
        appmsgid,
        content,
        updated_at: now,
      }, { onConflict: 'user_id,appmsgid' });

    if (error) {
      console.error('保存用户文章编辑失败:', error);
      return NextResponse.json(
        { success: false, error: '保存个人编辑失败' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, scope: 'user', updatedAt: now });
  } catch (error) {
    console.error('更新文章出错:', error);
    return NextResponse.json(
      { success: false, error: '服务器错误' },
      { status: 500 }
    );
  }
}
