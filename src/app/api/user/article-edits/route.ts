import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/auth';
import { supabase } from '@/storage/database/supabase-client';

export async function GET(request: NextRequest) {
  const user = getAuthUser(request);
  if (!user) {
    return NextResponse.json(
      { success: false, error: '请先登录' },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const limit = Math.min(parseInt(searchParams.get('limit') || '12', 10), 50);

  const { data, error } = await supabase
    .from('user_article_edits')
    .select(`
      appmsgid,
      updated_at,
      articles!user_article_edits_appmsgid_fkey (
        appmsgid,
        fakeid,
        title,
        cover,
        digest,
        create_time,
        official_accounts!articles_fakeid_official_accounts_fakeid_fk (
          nickname,
          round_head_img,
          alias
        )
      )
    `)
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.error('获取用户文章编辑失败:', error);
    return NextResponse.json(
      { success: false, error: '获取个人编辑失败' },
      { status: 500 }
    );
  }

  const edits = (data || []).map((row) => {
    const article = Array.isArray(row.articles) ? row.articles[0] : row.articles;
    const account = article?.official_accounts
      ? (Array.isArray(article.official_accounts) ? article.official_accounts[0] : article.official_accounts)
      : null;

    return {
      appmsgid: row.appmsgid,
      updatedAt: row.updated_at,
      article: article ? {
        appmsgid: article.appmsgid,
        fakeid: article.fakeid,
        title: article.title,
        cover: article.cover,
        digest: article.digest,
        createTime: article.create_time,
        officialAccount: account ? {
          nickname: account.nickname,
          roundHeadImg: account.round_head_img,
          alias: account.alias,
        } : null,
      } : null,
    };
  });

  return NextResponse.json({ success: true, edits });
}
