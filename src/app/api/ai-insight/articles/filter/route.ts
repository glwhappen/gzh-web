import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

export async function GET(request: NextRequest) {
  const supabase = getSupabaseClient();
  const { searchParams } = new URL(request.url);
  
  const fakeid = searchParams.get('fakeid');
  const keyword = searchParams.get('keyword');
  const startDate = searchParams.get('startDate');
  const endDate = searchParams.get('endDate');
  const hasContent = searchParams.get('hasContent');
  const page = parseInt(searchParams.get('page') || '1');
  const pageSize = parseInt(searchParams.get('pageSize') || '20');

  try {
    let query = supabase
      .from('articles')
      .select('*', { count: 'exact' })
      .eq('is_deleted', false);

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

    if (hasContent === 'true') {
      query = query.not('content', 'is', null).neq('content', '');
    } else if (hasContent === 'false') {
      query = query.or('content.is.null,content.eq.""');
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    query = query
      .order('create_time', { ascending: false })
      .range(from, to);

    const { data: articles, error, count } = await query;

    if (error) {
      console.error('查询文章失败:', error);
      return NextResponse.json({
        success: false,
        error: '查询失败',
      }, { status: 500 });
    }

    let statsQuery = supabase
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('is_deleted', false);

    if (fakeid && fakeid !== 'all') {
      const fakeids = fakeid.split(',').map((id: string) => id.trim()).filter((id: string) => id);
      if (fakeids.length === 1) {
        statsQuery = statsQuery.eq('fakeid', fakeids[0]);
      } else if (fakeids.length > 1) {
        statsQuery = statsQuery.in('fakeid', fakeids);
      }
    }

    if (keyword) {
      statsQuery = statsQuery.or(`title.ilike.%${keyword}%,digest.ilike.%${keyword}%`);
    }

    if (startDate) {
      statsQuery = statsQuery.gte('create_time', startDate);
    }

    if (endDate) {
      const endDateTime = new Date(endDate);
      endDateTime.setHours(23, 59, 59, 999);
      statsQuery = statsQuery.lte('create_time', endDateTime.toISOString());
    }

    const { count: totalCount } = await statsQuery;

    let withContentQuery = supabase
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('is_deleted', false)
      .not('content', 'is', null)
      .neq('content', '');

    if (fakeid && fakeid !== 'all') {
      const fakeids = fakeid.split(',').map((id: string) => id.trim()).filter((id: string) => id);
      if (fakeids.length === 1) {
        withContentQuery = withContentQuery.eq('fakeid', fakeids[0]);
      } else if (fakeids.length > 1) {
        withContentQuery = withContentQuery.in('fakeid', fakeids);
      }
    }

    if (keyword) {
      withContentQuery = withContentQuery.or(`title.ilike.%${keyword}%,digest.ilike.%${keyword}%`);
    }

    if (startDate) {
      withContentQuery = withContentQuery.gte('create_time', startDate);
    }

    if (endDate) {
      const endDateTime = new Date(endDate);
      endDateTime.setHours(23, 59, 59, 999);
      withContentQuery = withContentQuery.lte('create_time', endDateTime.toISOString());
    }

    const { count: withContentCount } = await withContentQuery;

    let withoutContentQuery = supabase
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('is_deleted', false)
      .or('content.is.null,content.eq.""');

    if (fakeid && fakeid !== 'all') {
      const fakeids = fakeid.split(',').map((id: string) => id.trim()).filter((id: string) => id);
      if (fakeids.length === 1) {
        withoutContentQuery = withoutContentQuery.eq('fakeid', fakeids[0]);
      } else if (fakeids.length > 1) {
        withoutContentQuery = withoutContentQuery.in('fakeid', fakeids);
      }
    }

    if (keyword) {
      withoutContentQuery = withoutContentQuery.or(`title.ilike.%${keyword}%,digest.ilike.%${keyword}%`);
    }

    if (startDate) {
      withoutContentQuery = withoutContentQuery.gte('create_time', startDate);
    }

    if (endDate) {
      const endDateTime = new Date(endDate);
      endDateTime.setHours(23, 59, 59, 999);
      withoutContentQuery = withoutContentQuery.lte('create_time', endDateTime.toISOString());
    }

    const { count: withoutContentCount } = await withoutContentQuery;

    return NextResponse.json({
      success: true,
      data: articles || [],
      pagination: {
        page,
        pageSize,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / pageSize),
      },
      stats: {
        total: totalCount || 0,
        withContent: withContentCount || 0,
        withoutContent: withoutContentCount || 0,
      },
    });

  } catch (error) {
    console.error('查询文章异常:', error);
    return NextResponse.json({
      success: false,
      error: '服务器错误',
    }, { status: 500 });
  }
}
