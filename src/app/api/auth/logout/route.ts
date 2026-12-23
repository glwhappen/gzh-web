import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie } from '@/lib/auth';

export async function POST(request: NextRequest) {
  const url = new URL(request.url);
  const response = NextResponse.redirect(new URL(url.searchParams.get('next') || '/gzh', url.origin));
  clearSessionCookie(response);
  return response;
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const response = NextResponse.redirect(new URL(url.searchParams.get('next') || '/gzh', url.origin));
  clearSessionCookie(response);
  return response;
}
