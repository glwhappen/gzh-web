import { randomUUID } from 'crypto';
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

export async function POST(request: NextRequest) {
  if (!isWorkerAuthorized(request)) {
    return NextResponse.json({ success: false, error: '未授权' }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const workerId = typeof body.workerId === 'string' && body.workerId.trim()
      ? body.workerId.trim().slice(0, 100)
      : 'anonymous-worker';
    const leaseSeconds = Number.isFinite(body.leaseSeconds)
      ? Math.max(60, Math.min(Number(body.leaseSeconds), 3600))
      : 900;
    const leaseToken = randomUUID();

    const { data, error } = await supabase.rpc('claim_article_content_job', {
      p_worker_id: workerId,
      p_lease_token: leaseToken,
      p_lease_seconds: leaseSeconds,
    });

    if (error) {
      console.error('领取文章内容任务失败:', error);
      return NextResponse.json(
        { success: false, error: '领取任务失败，请确认已执行 010_article_content_worker.sql 迁移' },
        { status: 500 }
      );
    }

    const article = Array.isArray(data) ? data[0] : data;
    if (!article) {
      return NextResponse.json({ success: true, noJob: true });
    }

    return NextResponse.json({
      success: true,
      noJob: false,
      job: {
        appmsgid: article.appmsgid,
        title: article.title,
        link: article.link,
        fakeid: article.fakeid,
        leaseToken: article.lease_token,
        leaseUntil: article.lease_until,
      },
    });
  } catch (error) {
    console.error('领取文章内容任务出错:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '服务器错误' },
      { status: 500 }
    );
  }
}
