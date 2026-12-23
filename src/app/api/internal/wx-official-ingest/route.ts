import { NextRequest, NextResponse } from 'next/server';
import { ingestWxOfficialArticles, isWxOfficialIngestAuthorized, parseWxOfficialPush } from '@/lib/wx-official-ingest';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!isWxOfficialIngestAuthorized(request.headers.get('authorization'), process.env.WX_OFFICIAL_INGEST_TOKEN)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const input = parseWxOfficialPush(await request.json().catch(() => null));
  if (!input) return NextResponse.json({ ok: false, error: 'Invalid article batch' }, { status: 400 });

  try {
    const articles = await ingestWxOfficialArticles(input);
    const inserted = articles.filter((article) => article.inserted).length;
    return NextResponse.json({ ok: true, inserted, existing: articles.length - inserted, articles });
  } catch {
    console.error('wx-official-ingest: database transaction failed');
    return NextResponse.json({ ok: false, error: 'Article ingest failed' }, { status: 500 });
  }
}
