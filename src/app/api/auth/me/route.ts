import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/auth';

export async function GET(request: NextRequest) {
  const user = getAuthUser(request);
  return NextResponse.json({
    success: true,
    authenticated: Boolean(user),
    user,
  });
}
