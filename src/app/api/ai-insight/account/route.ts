import { NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

export async function POST() {
  const supabase = getSupabaseClient();
  
  try {
    const { data: existingAccount, error: checkError } = await supabase
      .from('official_accounts')
      .select('*')
      .eq('fakeid', 'ai_insight_virtual')
      .single();

    if (existingAccount) {
      return NextResponse.json({
        success: true,
        message: 'AI洞察者已存在',
        data: existingAccount,
      });
    }

    const { data: newAccount, error: createError } = await supabase
      .from('official_accounts')
      .insert({
        fakeid: 'ai_insight_virtual',
        nickname: 'AI洞察者',
        alias: 'ai_insight',
        round_head_img: '/ai-insight-avatar.png',
        signature: '基于真实文章，AI智能生成的深度洞察',
        service_type: 0,
        verify_status: 0,
        account_id: null,
        created_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (createError) {
      console.error('创建AI洞察者失败:', createError);
      return NextResponse.json({
        success: false,
        error: '创建失败',
      }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: 'AI洞察者创建成功',
      data: newAccount,
    });

  } catch (error) {
    console.error('创建AI洞察者异常:', error);
    return NextResponse.json({
      success: false,
      error: '服务器错误',
    }, { status: 500 });
  }
}

export async function GET() {
  const supabase = getSupabaseClient();
  
  try {
    const { data: account, error } = await supabase
      .from('official_accounts')
      .select('*')
      .eq('fakeid', 'ai_insight_virtual')
      .single();

    if (error || !account) {
      return NextResponse.json({
        success: false,
        error: 'AI洞察者不存在',
      }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      data: account,
    });

  } catch (error) {
    console.error('获取AI洞察者失败:', error);
    return NextResponse.json({
      success: false,
      error: '服务器错误',
    }, { status: 500 });
  }
}
