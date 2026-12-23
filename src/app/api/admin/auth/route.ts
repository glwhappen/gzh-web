import { NextRequest, NextResponse } from 'next/server';
import { getAdminSessionCookieValue, isAdminRequest } from '@/lib/admin-auth';

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

export async function POST(request: NextRequest) {
	try {
		if (!ADMIN_PASSWORD) {
			return NextResponse.json({
				success: false,
				error: '后台密码未配置',
			}, { status: 500 });
		}

		const body = await request.json();
		const { password } = body;

		if (password === ADMIN_PASSWORD) {
			// 设置简单的 session cookie
			const response = NextResponse.json({ success: true });
			response.cookies.set('admin_auth', getAdminSessionCookieValue(), {
				httpOnly: true,
				secure: process.env.NODE_ENV === 'production',
				maxAge: 60 * 60 * 24, // 24小时
				sameSite: 'lax',
				path: '/',
			});
			return response;
		}

		return NextResponse.json({
			success: false,
			error: '密码错误',
		}, { status: 401 });

	} catch {
		return NextResponse.json({
			success: false,
			error: '验证失败',
		}, { status: 500 });
	}
}

export async function GET(request: NextRequest) {
	return NextResponse.json({
		authenticated: isAdminRequest(request),
	});
}

export async function DELETE() {
	const response = NextResponse.json({ success: true });
	response.cookies.delete('admin_auth');
	return response;
}
