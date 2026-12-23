import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { requireAdmin } from '@/lib/admin-auth';

// 获取账号列表（不返回完整 cookie）
export async function GET(request: NextRequest) {
	const unauthorized = requireAdmin(request);
	if (unauthorized) return unauthorized;

	try {
		const client = getSupabaseClient();
		
		const { data: allAccounts, error } = await client
			.from('accounts')
			.select('id, name, token, fingerprint, is_valid, is_default, last_used_at, created_at, cookie');

		if (error) throw error;

		// 脱敏处理 cookie
		const maskedAccounts = (allAccounts || []).map((acc: Record<string, unknown>) => ({
			...acc,
			cookie: undefined,
			cookiePreview: acc.cookie ? 
				String(acc.cookie).substring(0, 20) + '...' + String(acc.cookie).substring(String(acc.cookie).length - 20) 
				: '',
		}));

		return NextResponse.json({ success: true, data: maskedAccounts });
	} catch (error) {
		console.error('获取账号列表失败:', error);
		return NextResponse.json({ success: false, error: '获取失败' }, { status: 500 });
	}
}

// 创建账号
export async function POST(request: NextRequest) {
	const unauthorized = requireAdmin(request);
	if (unauthorized) return unauthorized;

	try {
		const body = await request.json();
		const { name, cookie, token, fingerprint, isDefault } = body;

		if (!cookie || !token) {
			return NextResponse.json({ success: false, error: 'Cookie 和 Token 必填' }, { status: 400 });
		}

		const client = getSupabaseClient();

		// 如果设为默认，先取消其他默认账号
		if (isDefault) {
			await client
				.from('accounts')
				.update({ is_default: false })
				.eq('is_default', true);
		}

		const { data: newAccount, error } = await client
			.from('accounts')
			.insert({
				name: name || '未命名账号',
				cookie,
				token,
				fingerprint: fingerprint || '',
				is_default: isDefault || false,
				is_valid: true,
			})
			.select()
			.single();

		if (error) throw error;

		return NextResponse.json({ success: true, data: newAccount });
	} catch (error) {
		console.error('创建账号失败:', error);
		return NextResponse.json({ success: false, error: '创建失败' }, { status: 500 });
	}
}

// 更新账号
export async function PUT(request: NextRequest) {
	const unauthorized = requireAdmin(request);
	if (unauthorized) return unauthorized;

	try {
		const body = await request.json();
		const { id, name, cookie, token, fingerprint, isDefault, isValid } = body;

		if (!id) {
			return NextResponse.json({ success: false, error: '账号ID必填' }, { status: 400 });
		}

		const client = getSupabaseClient();

		// 如果设为默认，先取消其他默认账号
		if (isDefault) {
			await client
				.from('accounts')
				.update({ is_default: false })
				.eq('is_default', true);
		}

		const updateData: Record<string, unknown> = {};
		if (name !== undefined) updateData.name = name;
		if (cookie !== undefined) updateData.cookie = cookie;
		if (token !== undefined) updateData.token = token;
		if (fingerprint !== undefined) updateData.fingerprint = fingerprint;
		if (isDefault !== undefined) updateData.is_default = isDefault;
		if (isValid !== undefined) updateData.is_valid = isValid;

		const { data: updated, error } = await client
			.from('accounts')
			.update(updateData)
			.eq('id', id)
			.select()
			.single();

		if (error) throw error;

		if (!updated) {
			return NextResponse.json({ success: false, error: '账号不存在' }, { status: 404 });
		}

		return NextResponse.json({ success: true, data: updated });
	} catch (error) {
		console.error('更新账号失败:', error);
		return NextResponse.json({ success: false, error: '更新失败' }, { status: 500 });
	}
}

// 删除账号
export async function DELETE(request: NextRequest) {
	const unauthorized = requireAdmin(request);
	if (unauthorized) return unauthorized;

	try {
		const { searchParams } = new URL(request.url);
		const id = searchParams.get('id');

		if (!id) {
			return NextResponse.json({ success: false, error: '账号ID必填' }, { status: 400 });
		}

		const client = getSupabaseClient();
		
		await client
			.from('accounts')
			.delete()
			.eq('id', Number(id));

		return NextResponse.json({ success: true });
	} catch (error) {
		console.error('删除账号失败:', error);
		return NextResponse.json({ success: false, error: '删除失败' }, { status: 500 });
	}
}
