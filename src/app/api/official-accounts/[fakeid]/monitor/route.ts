import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';
import { getAuthUser } from '@/lib/auth';
import {
  getOfficialAccountPreference,
  updateOfficialAccountPreference,
} from '@/lib/user-official-account-prefs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ fakeid: string }> }
) {
  try {
    const { fakeid } = await params;
    const user = getAuthUser(request);
    if (!user) {
      return NextResponse.json(
        { success: false, error: '请先登录' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { enabled } = body;

    if (typeof enabled !== 'boolean') {
      return NextResponse.json(
        { success: false, error: '请提供 enabled 参数' },
        { status: 400 }
      );
    }

    const { data: account, error: fetchError } = await supabase
      .from('official_accounts')
      .select('fakeid, nickname')
      .eq('fakeid', fakeid)
      .single();

    if (fetchError || !account) {
      return NextResponse.json(
        { success: false, error: '公众号不存在' },
        { status: 404 }
      );
    }

    const preference = await updateOfficialAccountPreference({
      userId: user.id,
      fakeid,
      isMonitoring: enabled,
    });

    return NextResponse.json({
      success: true,
      message: enabled 
        ? `已开启监听，间隔 ${preference.monitorInterval && preference.monitorInterval > 99 ? (preference.monitorInterval / 60).toFixed(1) + '小时' : preference.monitorInterval + '分钟'}` 
        : '已关闭监听',
      monitorInterval: preference.monitorInterval,
      data: {
        monitor_enabled: preference.systemMonitorEnabled,
        monitor_interval: preference.monitorInterval,
        last_monitored_at: null,
        user_monitoring: preference.isMonitoring,
        listener_count: preference.listenerCount,
      },
    });

  } catch (error) {
    console.error('[Monitor API] 异常:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '服务器错误' },
      { status: 500 }
    );
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ fakeid: string }> }
) {
  try {
    const { fakeid } = await params;
    const user = getAuthUser(request);

    const { data: account, error } = await supabase
      .from('official_accounts')
      .select('monitor_enabled, monitor_interval, last_monitored_at')
      .eq('fakeid', fakeid)
      .single();

    if (error || !account) {
      return NextResponse.json(
        { success: false, error: '公众号不存在' },
        { status: 404 }
      );
    }

    const preference = await getOfficialAccountPreference(user?.id || null, fakeid);

    return NextResponse.json({
      success: true,
      authenticated: Boolean(user),
      data: {
        ...account,
        user_monitoring: preference.isMonitoring,
        user_favorite: preference.isFavorite,
        listener_count: preference.listenerCount,
      },
    });

  } catch (error) {
    console.error('[Monitor API] 查询失败:', error);
    return NextResponse.json(
      { success: false, error: '服务器错误' },
      { status: 500 }
    );
  }
}
