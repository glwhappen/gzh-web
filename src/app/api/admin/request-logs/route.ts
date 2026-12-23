import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

// 获取微信请求日志列表
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1', 10);
    const pageSize = parseInt(searchParams.get('pageSize') || '50', 10);
    const requestType = searchParams.get('requestType'); // 'search' | 'articles'
    const isSuccess = searchParams.get('isSuccess'); // 'true' | 'false'
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    const client = getSupabaseClient();

    // 先获取日志
    let query = client
      .from('wechat_request_logs')
      .select('*', { count: 'exact' });

    // 过滤条件
    if (requestType) {
      query = query.eq('request_type', requestType);
    }
    if (isSuccess !== null && isSuccess !== '') {
      query = query.eq('is_success', isSuccess === 'true');
    }
    if (startDate) {
      query = query.gte('created_at', startDate);
    }
    if (endDate) {
      query = query.lte('created_at', endDate);
    }

    // 分页
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      return NextResponse.json({
        success: false,
        error: error.message,
      }, { status: 500 });
    }

    // 获取所有涉及的 fakeid
    const fakeids = [...new Set((data || [])
      .filter((row: Record<string, unknown>) => row.fakeid)
      .map((row: Record<string, unknown>) => row.fakeid))];

    // 查询公众号名称
    let accountNames: Record<string, string> = {};
    if (fakeids.length > 0) {
      const { data: accounts } = await client
        .from('official_accounts')
        .select('fakeid, nickname')
        .in('fakeid', fakeids);
      
      if (accounts) {
        accountNames = accounts.reduce((acc, account) => {
          acc[account.fakeid] = account.nickname;
          return acc;
        }, {} as Record<string, string>);
      }
    }

    // 转换字段名为 camelCase，并添加公众号名称
    const transformedData = (data || []).map((row: Record<string, unknown>) => ({
      id: row.id,
      requestType: row.request_type,
      accountId: row.account_id,
      fakeid: row.fakeid,
      accountName: row.fakeid ? accountNames[row.fakeid as string] || null : null,
      keyword: row.keyword,
      requestUrl: row.request_url,
      requestParams: row.request_params,
      responseStatus: row.response_status,
      wechatRetCode: row.wechat_ret_code,
      wechatErrMsg: row.wechat_err_msg,
      isSuccess: row.is_success,
      resultCount: row.result_count,
      durationMs: row.duration_ms,
      errorMessage: row.error_message,
      createdAt: row.created_at,
    }));

    return NextResponse.json({
      success: true,
      data: transformedData,
      pagination: {
        page,
        pageSize,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / pageSize),
      },
    });
  } catch (error) {
    console.error('获取请求日志失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '未知错误',
    }, { status: 500 });
  }
}

// 删除日志（可选，用于清理旧日志）
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const beforeDate = searchParams.get('beforeDate'); // 删除此日期之前的日志

    if (!beforeDate) {
      return NextResponse.json({
        success: false,
        error: '请指定删除日期',
      }, { status: 400 });
    }

    const client = getSupabaseClient();

    const { error } = await client
      .from('wechat_request_logs')
      .delete()
      .lt('created_at', beforeDate);

    if (error) {
      return NextResponse.json({
        success: false,
        error: error.message,
      }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: `已删除 ${beforeDate} 之前的日志`,
    });
  } catch (error) {
    console.error('删除日志失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '未知错误',
    }, { status: 500 });
  }
}
