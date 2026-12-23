import { NextRequest } from 'next/server';
import { redirectToLogin } from '@/lib/auth';

export async function GET(request: NextRequest) {
  return redirectToLogin(request);
}
