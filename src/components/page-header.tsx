'use client';

import Link from 'next/link';
import { Home } from 'lucide-react';
import { UserStatus } from '@/components/user-status';

export interface PageHeaderProps {
	title: string;
	/** 首页链接文字，不传则只显示图标 */
	homeLabel?: string;
	/** 右侧内容（如搜索框） */
	rightContent?: React.ReactNode;
	/** 下方内容（如搜索框、提示信息） */
	bottomContent?: React.ReactNode;
	/** 是否显示首页链接，默认 true */
	showHome?: boolean;
}

/**
 * 页面顶部导航栏组件
 * 
 * @example
 * // 简单标题 + 右侧搜索
 * <PageHeader title="文章列表" rightContent={<SearchBox />} />
 * 
 * @example
 * // 标题 + 下方搜索框
 * <PageHeader title="公众号搜索" bottomContent={<SearchBox />} />
 */
export function PageHeader({ 
	title, 
	homeLabel, 
	rightContent, 
	bottomContent,
	showHome = true 
}: PageHeaderProps) {
	return (
		<header className="bg-white border-b border-gray-200 sticky top-0 z-50">
			<div className="max-w-4xl mx-auto px-4 py-3 sm:py-4">
				{/* 主行：首页 + 标题 + 右侧内容 */}
				<div className="flex items-center justify-between gap-2 sm:gap-4">
					{/* 左侧：首页 + 标题 */}
					<div className="flex items-center gap-2 sm:gap-3 min-w-0">
						{showHome && (
							<>
								<Link href="/" className="flex items-center gap-1 sm:gap-2 text-gray-600 hover:text-gray-900 flex-shrink-0 p-2 -ml-2 sm:p-1 sm:-ml-1 active:bg-gray-100 rounded-lg touch-manipulation">
									<Home className="w-5 h-5" />
									<span className="text-sm hidden sm:inline">{homeLabel || '首页'}</span>
								</Link>
								<div className="h-4 w-px bg-gray-300 flex-shrink-0" />
							</>
						)}
						<h1 className="text-base sm:text-lg font-semibold text-gray-900 truncate">{title}</h1>
					</div>
					
					{/* 右侧内容 - 桌面端 */}
					<div className="hidden sm:flex items-center gap-2 flex-shrink-0">
						{rightContent}
						<UserStatus />
					</div>
				</div>
				
				{/* 右侧内容 - 移动端在下方显示 */}
				<div className="mt-3 sm:hidden flex flex-col gap-3">
					{rightContent}
					<div className="self-start">
						<UserStatus />
					</div>
				</div>
				
				{/* 下方内容 */}
				{bottomContent && (
					<div className="mt-3 sm:mt-4">
						{bottomContent}
					</div>
				)}
			</div>
		</header>
	);
}
