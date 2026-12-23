import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

// 获取请求统计分析
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get('startDate') || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(); // 默认最近7天
    const endDate = searchParams.get('endDate') || new Date().toISOString();

    const client = getSupabaseClient();

    // 1. 总体统计（包含 created_at 用于日期分组）
    const { data: totalStats } = await client
      .from('wechat_request_logs')
      .select('created_at, is_success, request_type, duration_ms, wechat_ret_code')
      .gte('created_at', startDate)
      .lte('created_at', endDate);

    // 2. 计算统计数据
    const total = totalStats?.length || 0;
    const successCount = totalStats?.filter(s => s.is_success).length || 0;
    const failCount = total - successCount;
    
    const searchCount = totalStats?.filter(s => s.request_type === 'search').length || 0;
    const articlesCount = totalStats?.filter(s => s.request_type === 'articles').length || 0;

    // 频率控制错误
    const freqControlCount = totalStats?.filter(s => s.wechat_ret_code !== 0 && s.wechat_ret_code !== 200003).length || 0;

    // 平均耗时
    const durations = totalStats?.filter(s => s.duration_ms).map(s => s.duration_ms) || [];
    const avgDuration = durations.length > 0 
      ? Math.round(durations.reduce((a, b) => (a || 0) + (b || 0), 0) / durations.length)
      : 0;

    // 3. 按日期分组统计
    const dailyMap = new Map<string, { total: number; success: number; fail: number }>();
    totalStats?.forEach(stat => {
      if (!stat.created_at) return;
      const date = new Date(stat.created_at).toISOString().split('T')[0];
      const current = dailyMap.get(date) || { total: 0, success: 0, fail: 0 };
      current.total++;
      if (stat.is_success) {
        current.success++;
      } else {
        current.fail++;
      }
      dailyMap.set(date, current);
    });

    const dailyStats = Array.from(dailyMap.entries())
      .map(([date, stats]) => ({ date, ...stats }))
      .sort((a, b) => a.date.localeCompare(b.date));

    // 4. 按小时分组统计（今天）
    const today = new Date().toISOString().split('T')[0];
    const { data: todayLogs } = await client
      .from('wechat_request_logs')
      .select('created_at')
      .gte('created_at', `${today}T00:00:00`)
      .lte('created_at', `${today}T23:59:59`);

    const hourlyMap = new Map<number, number>();
    for (let i = 0; i < 24; i++) {
      hourlyMap.set(i, 0);
    }
    todayLogs?.forEach(log => {
      if (!log.created_at) return;
      const hour = new Date(log.created_at).getHours();
      hourlyMap.set(hour, (hourlyMap.get(hour) || 0) + 1);
    });

    const hourlyDistribution = Array.from(hourlyMap.entries())
      .map(([hour, count]) => ({ hour, count }))
      .sort((a, b) => a.hour - b.hour);

    // 5. 错误类型统计
    const errorMap = new Map<string, number>();
    totalStats?.filter(s => !s.is_success).forEach(stat => {
      const errorCode = stat.wechat_ret_code?.toString() || 'unknown';
      errorMap.set(errorCode, (errorMap.get(errorCode) || 0) + 1);
    });

    const errorStats = Array.from(errorMap.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count);

    return NextResponse.json({
      success: true,
      data: {
        summary: {
          total,
          successCount,
          failCount,
          successRate: total > 0 ? Math.round((successCount / total) * 100) : 0,
          searchCount,
          articlesCount,
          freqControlCount,
          avgDuration,
        },
        dailyStats,
        hourlyDistribution,
        errorStats,
      },
    });
  } catch (error) {
    console.error('获取统计数据失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '未知错误',
    }, { status: 500 });
  }
}
