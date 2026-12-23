import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/auth';
import { getSupabaseClient } from '@/storage/database/supabase-client';

export async function GET(request: NextRequest) {
  const user = getAuthUser(request);
  if (!user) {
    return NextResponse.json({
      success: false,
      error: '请先登录',
    }, { status: 401 });
  }

  const supabase = getSupabaseClient();
  
  try {
    const { data: articles, error } = await supabase
      .from('articles')
      .select('appmsgid, title, digest, create_time, source_articles')
      .eq('fakeid', 'ai_insight_virtual')
      .eq('generated_by_user_id', user.id)
      .eq('is_deleted', false)
      .order('create_time', { ascending: false })
      .limit(20);

    if (error) {
      console.error('[AI生成文章列表] 查询失败:', error);
      return NextResponse.json({
        success: false,
        error: '查询失败',
      }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      data: articles || [],
    });
  } catch (error) {
    console.error('[AI生成文章列表] 错误:', error);
    return NextResponse.json({
      success: false,
      error: '服务器错误',
    }, { status: 500 });
  }
}
