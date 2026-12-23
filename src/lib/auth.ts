import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';

const SESSION_COOKIE = 'gzh_session';
const STATE_COOKIE = 'gzh_oidc_state';
const NONCE_COOKIE = 'gzh_oidc_nonce';
const NEXT_COOKIE = 'gzh_oidc_next';
const SESSION_MAX_AGE = 12 * 60 * 60;
const OIDC_SCOPES = 'openid profile email';

export interface AuthUser {
  id: string;
  subject: string;
  username: string | null;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

interface SessionPayload extends AuthUser {
  exp: number;
}

function baseUrl() {
  return process.env.APP_BASE_URL || 'http://localhost:5000';
}

function clientId() {
  return process.env.GZH_OIDC_CLIENT_ID;
}

function clientSecret() {
  return process.env.GZH_OIDC_CLIENT_SECRET;
}

function sessionSecret() {
  const secret = process.env.GZH_SESSION_SECRET || clientSecret();
  if (!secret) throw new Error('GZH_SESSION_SECRET is required to sign sessions');
  return secret;
}

function callbackUrl() {
  return `${baseUrl()}/api/auth/callback`;
}

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString('base64url');
}

function hmac(value: string) {
  return crypto.createHmac('sha256', sessionSecret()).update(value).digest('base64url');
}

function decodeJwt(token?: string): Record<string, any> | null {
  if (!token || token.split('.').length < 2) return null;
  const payload = token.split('.')[1];
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function signSession(user: AuthUser) {
  const payload: SessionPayload = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
  };
  const encoded = b64url(JSON.stringify(payload));
  return `${encoded}.${hmac(encoded)}`;
}

function verifySession(value?: string): SessionPayload | null {
  if (!value || !(process.env.GZH_SESSION_SECRET || clientSecret())) return null;
  const [encoded, signature] = value.split('.');
  if (!encoded || !signature || hmac(encoded) !== signature) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.id || !payload.subject || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function getAuthUser(request: NextRequest): AuthUser | null {
  const session = verifySession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return null;
  const { exp: _exp, ...user } = session;
  return user;
}

export function setSessionCookie(response: NextResponse, user: AuthUser) {
  response.cookies.set(SESSION_COOKIE, signSession(user), {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  });
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export function redirectToLogin(request: NextRequest) {
  const authorizeUrl = process.env.GZH_OIDC_AUTH_URL;
  const id = clientId();
  if (!id || !authorizeUrl) {
    return NextResponse.json({ success: false, error: 'OIDC 尚未配置' }, { status: 503 });
  }
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const url = new URL(authorizeUrl);
  url.searchParams.set('client_id', id);
  url.searchParams.set('redirect_uri', callbackUrl());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', OIDC_SCOPES);
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);

  const current = new URL(request.url);
  const next = current.searchParams.get('next') || '/gzh';
  const response = NextResponse.redirect(url);
  const cookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 10 * 60,
  };
  response.cookies.set(STATE_COOKIE, state, cookieOptions);
  response.cookies.set(NONCE_COOKIE, nonce, cookieOptions);
  response.cookies.set(NEXT_COOKIE, next.startsWith('/') ? next : '/gzh', cookieOptions);
  return response;
}

export async function handleOidcCallback(request: NextRequest) {
  const tokenUrl = process.env.GZH_OIDC_TOKEN_URL;
  const userinfoUrl = process.env.GZH_OIDC_USERINFO_URL;
  if (!clientId() || !clientSecret() || !tokenUrl || !userinfoUrl) {
    return NextResponse.json({ success: false, error: 'OIDC 尚未配置' }, { status: 503 });
  }

  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const expectedState = request.cookies.get(STATE_COOKIE)?.value;
  const expectedNonce = request.cookies.get(NONCE_COOKIE)?.value;
  const next = request.cookies.get(NEXT_COOKIE)?.value || '/gzh';

  if (!code || !state || state !== expectedState) {
    return NextResponse.json({ success: false, error: 'OIDC state 校验失败' }, { status: 400 });
  }

  const tokenResponse = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId()}:${clientSecret()}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUrl(),
    }),
  });
  const tokens = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok) {
    console.error('[Auth] token exchange failed:', tokens);
    return NextResponse.json({ success: false, error: '换取登录令牌失败' }, { status: 502 });
  }

  const idClaims = decodeJwt(tokens.id_token);
  if (expectedNonce && idClaims?.nonce && idClaims.nonce !== expectedNonce) {
    return NextResponse.json({ success: false, error: 'OIDC nonce 校验失败' }, { status: 400 });
  }

  const userinfoResponse = await fetch(userinfoUrl, {
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${tokens.access_token}`,
    },
  });
  const userinfo = await userinfoResponse.json().catch(() => ({}));
  const claims = { ...(idClaims || {}), ...(userinfo || {}) };
  const subject = claims.sub;
  if (!subject) {
    return NextResponse.json({ success: false, error: 'OIDC 未返回用户标识' }, { status: 502 });
  }

  const userRecord = {
    subject,
    username: claims.preferred_username || claims.nickname || claims.email || null,
    email: claims.email || null,
    display_name: claims.name || claims.preferred_username || claims.email || null,
    avatar_url: claims.picture || null,
    last_seen_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('app_users')
    .upsert(userRecord, { onConflict: 'subject' })
    .select('id, subject, username, email, display_name, avatar_url')
    .single();

  if (error || !data) {
    console.error('[Auth] upsert user failed:', error);
    return NextResponse.json({ success: false, error: '保存用户失败' }, { status: 500 });
  }

  const user: AuthUser = {
    id: data.id,
    subject: data.subject,
    username: data.username,
    email: data.email,
    displayName: data.display_name,
    avatarUrl: data.avatar_url,
  };

  const response = NextResponse.redirect(new URL(next, baseUrl()));
  setSessionCookie(response, user);
  response.cookies.delete(STATE_COOKIE);
  response.cookies.delete(NONCE_COOKIE);
  response.cookies.delete(NEXT_COOKIE);
  return response;
}
