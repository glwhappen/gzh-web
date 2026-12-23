import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

/**
 * 文章列表 API
 * 支持搜索、筛选、排序、分页
 * 
 * GET /api/articles/list
 * 参数:
 * - page: 页码（默认1）
 * - pageSize: 每页数量（默认12）
 * - keyword: 搜索关键词（标题模糊匹配）
 * - fakeid: 按公众号筛选
 * - hasContent: 只看有内容的文章 (true/false)
 * - today: 只看今天的文章 (true/false)
 * - latestPerAccount: 每个公众号只看最新一篇 (true/false)
 * - sortBy: 排序字段 - createTime(默认)
 * - sortOrder: 排序方向 - desc(默认)、asc
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    
    // 分页参数
    const page = parseInt(searchParams.get('page') || '1', 10);
    const pageSize = parseInt(searchParams.get('pageSize') || '12', 10);
    
    // 搜索和筛选参数
    const keyword = searchParams.get('keyword')?.trim() || '';
    const fakeid = searchParams.get('fakeid')?.trim() || '';
    
    // 过滤参数
    const hasContent = searchParams.get('hasContent') === 'true';
    const noContent = searchParams.get('noContent') === 'true';
    const today = searchParams.get('today') === 'true';
    const recentDays = searchParams.get('recentDays') === 'true';
    const latestPerAccount = searchParams.get('latestPerAccount') === 'true';
    
    // 排序参数
    const sortBy = searchParams.get('sortBy') || 'createTime';
    const sortOrder = searchParams.get('sortOrder') || 'desc';
    
    const supabase = getSupabaseClient();
    const offset = (page - 1) * pageSize;
    
    // 先获取未筛选的总数
    const { count: totalCount } = await supabase
      .from('articles')
      .select('id', { count: 'exact', head: true })
      .eq('is_deleted', false);

    // 构建查询
    let query = supabase
      .from('articles')
      .select(`
        id,
        appmsgid,
        fakeid,
        title,
        cover,
        link,
        digest,
        author_name,
        create_time,
        update_time,
        is_deleted,
        content,
        content_fetched_at,
        official_accounts!articles_fakeid_official_accounts_fakeid_fk (
          nickname,
          round_head_img,
          alias
        )
      `, { count: 'exact' });
    
    // 搜索条件
    if (keyword) {
      query = query.ilike('title', `%${keyword}%`);
    }
    
    // 筛选条件
    if (fakeid) {
      query = query.eq('fakeid', fakeid);
    }
    
    // 只看有内容的文章
    if (hasContent) {
      query = query.not('content', 'is', null);
      query = query.neq('content', '');
    }
    
    // 只看无内容的文章
    if (noContent) {
      query = query.or('content.is.null,content.eq.""');
    }
    
    // 只看今天的文章
    if (today) {
      const now = new Date();
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const startOfDayStr = startOfDay.toISOString();
      const nowStr = now.toISOString();
      query = query.gte('create_time', startOfDayStr);
      query = query.lte('create_time', nowStr);
    }
    
    // 昨日至今的文章
    if (recentDays) {
      const now = new Date();
      const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      const yesterdayStartStr = yesterday.toISOString();
      const nowStr = now.toISOString();
      query = query.gte('create_time', yesterdayStartStr);
      query = query.lte('create_time', nowStr);
    }
    
    // 排除已删除的文章
    query = query.eq('is_deleted', false);
    
    // 排序
    const orderColumn = sortBy === 'createTime' ? 'create_time' : 'create_time';
    query = query.order(orderColumn, { ascending: sortOrder === 'asc' });
    
    // 分页
    query = query.range(offset, offset + pageSize - 1);
    
    const { data, error, count } = await query;
    
    if (error) {
      console.error('查询文章列表失败:', error);
      return NextResponse.json(
        { error: '查询文章列表失败' },
        { status: 500 }
      );
    }
    
    // 格式化返回数据
    const articles = (data || []).map(article => {
      // Supabase join 可能返回数组或单个对象
      const oa = article.official_accounts;
      const officialAccountData = Array.isArray(oa) ? oa[0] : oa;
      
      return {
        appmsgid: article.appmsgid,
        fakeid: article.fakeid,
        title: article.title,
        cover: article.cover,
        link: article.link,
        digest: article.digest,
        authorName: article.author_name,
        createTime: article.create_time,
        updateTime: article.update_time,
        hasContent: !!article.content,
        officialAccount: officialAccountData ? {
          nickname: officialAccountData.nickname,
          roundHeadImg: officialAccountData.round_head_img,
          alias: officialAccountData.alias,
        } : null,
      };
    });
    
    const totalPages = Math.ceil((count || 0) / pageSize);
    
    return NextResponse.json({
      articles,
      pagination: {
        page,
        pageSize,
        total: count || 0,
        totalPages,
        hasMore: page < totalPages,
      },
      totalCount: totalCount || 0,
      filters: {
        keyword,
        fakeid,
      },
      sort: {
        sortBy,
        sortOrder,
      },
    });
    
  } catch (error) {
    console.error('文章列表 API 错误:', error);
    return NextResponse.json(
      { error: '服务器内部错误' },
      { status: 500 }
    );
  }
}
