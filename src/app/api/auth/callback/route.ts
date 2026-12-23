import { NextRequest } from 'next/server';
import { handleOidcCallback } from '@/lib/auth';

export async function GET(request: NextRequest) {
  return handleOidcCallback(request);
}
