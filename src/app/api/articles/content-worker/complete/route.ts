import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';

function isWorkerAuthorized(request: NextRequest): boolean {
  const expected = process.env.ARTICLE_WORKER_TOKEN;
  if (!expected) {
    return false;
  }

  const authorization = request.headers.get('authorization') || '';
  const token = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length).trim()
    : request.headers.get('x-worker-token');

  return token === expected;
}

function normalizeMetadata(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object') {
    return {
      author: null,
      digest: null,
      cover: null,
      copyrightStat: null,
      sourceUrl: null,
    };
  }

  const value = metadata as Record<string, unknown>;
  return {
    author: typeof value.author === 'string' ? value.author : null,
    digest: typeof value.digest === 'string' ? value.digest : null,
    cover: typeof value.cover === 'string' ? value.cover : null,
    copyrightStat: typeof value.copyrightStat === 'number' ? value.copyrightStat : null,
    sourceUrl: typeof value.sourceUrl === 'string' ? value.sourceUrl : null,
  };
}

export async function POST(request: NextRequest) {
  if (!isWorkerAuthorized(request)) {
    return NextResponse.json({ success: false, error: '未授权' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const appmsgid = typeof body.appmsgid === 'string' ? body.appmsgid : '';
    const leaseToken = typeof body.leaseToken === 'string' ? body.leaseToken : '';

    if (!appmsgid || !leaseToken) {
      return NextResponse.json({ success: false, error: '缺少 appmsgid 或 leaseToken' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const metadata = normalizeMetadata(body.metadata);
    const content = typeof body.content === 'string' ? body.content : null;
    const errorMessage = typeof body.error === 'string' ? body.error.slice(0, 2000) : null;
    const deleted = body.deleted === true;

    const updateData: Record<string, unknown> = {
      content_fetching: false,
      content_fetch_lease_until: null,
      content_fetch_lease_token: null,
    };

    if (content) {
      updateData.content = content;
      updateData.metadata = metadata;
      updateData.content_fetched_at = now;
      updateData.content_fetch_failed_at = null;
      updateData.content_fetch_error = null;

      if (metadata.author) {
        updateData.author_name = metadata.author;
      }
      if (metadata.digest) {
        updateData.digest = metadata.digest;
      }
    } else {
      updateData.content_fetch_failed_at = now;
      updateData.content_fetch_error = errorMessage || 'worker 未返回正文内容';
      if (deleted) {
        updateData.is_deleted = true;
      }
    }

    const { data, error } = await supabase
      .from('articles')
      .update(updateData)
      .eq('appmsgid', appmsgid)
      .eq('content_fetch_lease_token', leaseToken)
      .select('appmsgid')
      .maybeSingle();

    if (error) {
      console.error('提交文章内容任务失败:', error);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json(
        { success: false, error: '任务租约已失效或不属于当前 worker' },
        { status: 409 }
      );
    }

    return NextResponse.json({ success: true, appmsgid, hasContent: Boolean(content) });
  } catch (error) {
    console.error('提交文章内容任务出错:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '服务器错误' },
      { status: 500 }
    );
  }
}
