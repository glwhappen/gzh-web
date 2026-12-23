import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { requireAdmin } from '@/lib/admin-auth';

// GET - 获取所有账号列表
export async function GET(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('accounts')
      .select('id, name, token, fingerprint, is_valid, last_used_at, created_at')
      .order('created_at', { ascending: false });

    if (error) throw new Error(`查询账号失败: ${error.message}`);

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('获取账号列表失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    );
  }
}

// POST - 创建新账号
export async function POST(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const body = await request.json();
    const { name, cookie, token, fingerprint } = body;

    if (!cookie || !token) {
      return NextResponse.json(
        { success: false, error: 'cookie 和 token 为必填项' },
        { status: 400 }
      );
    }

    const client = getSupabaseClient();
    const { data, error } = await client
      .from('accounts')
      .insert({
        name: name || '未命名账号',
        cookie,
        token,
        fingerprint: fingerprint || '',
        is_valid: true,
      })
      .select('id, name, token, fingerprint, is_valid, created_at')
      .single();

    if (error) throw new Error(`创建账号失败: ${error.message}`);

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('创建账号失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    );
  }
}

// DELETE - 删除账号
export async function DELETE(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { success: false, error: '缺少账号 ID' },
        { status: 400 }
      );
    }

    const client = getSupabaseClient();
    
    // 先删除关联的搜索关键词
    await client.from('search_keywords').delete().eq('account_id', id);
    
    // 删除账号
    const { error } = await client.from('accounts').delete().eq('id', id);

    if (error) throw new Error(`删除账号失败: ${error.message}`);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('删除账号失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    );
  }
}

// PUT - 更新账号
export async function PUT(request: NextRequest) {
  const unauthorized = requireAdmin(request);
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const body = await request.json();
    const { id, name, cookie, token, fingerprint, is_valid } = body;

    if (!id) {
      return NextResponse.json(
        { success: false, error: '缺少账号 ID' },
        { status: 400 }
      );
    }

    const client = getSupabaseClient();
    const updateData: Record<string, unknown> = {};
    
    if (name !== undefined) updateData.name = name;
    if (cookie !== undefined) updateData.cookie = cookie;
    if (token !== undefined) updateData.token = token;
    if (fingerprint !== undefined) updateData.fingerprint = fingerprint;
    if (is_valid !== undefined) updateData.is_valid = is_valid;

    const { data, error } = await client
      .from('accounts')
      .update(updateData)
      .eq('id', id)
      .select('id, name, token, fingerprint, is_valid, last_used_at')
      .maybeSingle();

    if (error) throw new Error(`更新账号失败: ${error.message}`);
    if (!data) {
      return NextResponse.json(
        { success: false, error: '账号不存在' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('更新账号失败:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    );
  }
}
