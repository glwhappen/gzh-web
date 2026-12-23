import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/auth';
import {
  getOfficialAccountPreference,
  updateOfficialAccountPreference,
} from '@/lib/user-official-account-prefs';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ fakeid: string }> },
) {
  const { fakeid } = await params;
  const user = getAuthUser(request);
  const preference = await getOfficialAccountPreference(user?.id || null, fakeid);
  return NextResponse.json({
    success: true,
    authenticated: Boolean(user),
    data: preference,
  });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ fakeid: string }> },
) {
  const user = getAuthUser(request);
  if (!user) {
    return NextResponse.json({ success: false, error: '请先登录' }, { status: 401 });
  }

  const { fakeid } = await params;
  const body = await request.json().catch(() => ({}));
  const patch: { isFavorite?: boolean; isMonitoring?: boolean } = {};
  if (typeof body.isFavorite === 'boolean') patch.isFavorite = body.isFavorite;
  if (typeof body.isMonitoring === 'boolean') patch.isMonitoring = body.isMonitoring;

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ success: false, error: '没有可更新的字段' }, { status: 400 });
  }

  try {
    const preference = await updateOfficialAccountPreference({
      userId: user.id,
      fakeid,
      ...patch,
    });
    return NextResponse.json({ success: true, data: preference });
  } catch (error) {
    console.error('[UserPref API] 更新失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '更新失败' },
      { status: 500 },
    );
  }
}
