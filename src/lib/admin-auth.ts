import { createHmac, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

function getAdminSessionSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD;

  if (!secret) {
    throw new Error('ADMIN_SESSION_SECRET or ADMIN_PASSWORD must be configured');
  }

  return secret;
}

function getAdminSessionToken(): string {
  return createHmac('sha256', getAdminSessionSecret())
    .update('admin-auth')
    .digest('hex');
}

export function isAdminRequest(request: NextRequest): boolean {
  const cookieValue = request.cookies.get('admin_auth')?.value;
  if (!cookieValue) {
    return false;
  }

  const expected = getAdminSessionToken();
  const cookieBuffer = Buffer.from(cookieValue);
  const expectedBuffer = Buffer.from(expected);

  if (cookieBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(cookieBuffer, expectedBuffer);
}

export function getAdminSessionCookieValue(): string {
  return getAdminSessionToken();
}

export function requireAdmin(request: NextRequest): NextResponse | null {
  if (isAdminRequest(request)) {
    return null;
  }

  return NextResponse.json(
    {
      success: false,
      error: '未授权',
    },
    { status: 401 }
  );
}
