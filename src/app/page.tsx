'use client';

import Link from 'next/link';
import { 
	Search, 
	Newspaper, 
	Users, 
	Settings,
	ArrowRight,
	Code,
	Sparkles,
	UserRound
} from 'lucide-react';
import { UserStatus } from '@/components/user-status';

export default function HomePage() {
	const buildTime = process.env.NEXT_PUBLIC_BUILD_TIME || 'dev';

	return (
		<div className="min-h-screen bg-gradient-to-b from-gray-50 to-white">
			{/* Hero Section */}
			<div className="max-w-4xl mx-auto px-4 pt-6 pb-16">
				<div className="mb-12 flex justify-end">
					<UserStatus />
				</div>
				<div className="text-center mb-12">
					<h1 className="text-4xl font-bold text-gray-900 mb-4">
						微信公众号文章管理
					</h1>
					<p className="text-lg text-gray-600 max-w-2xl mx-auto">
						搜索公众号、浏览文章内容、管理数据源
					</p>
				</div>

				{/* Navigation Cards */}
				<div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl mx-auto">
					{/* 公众号搜索 */}
					<Link 
						href="/gzh"
						className="group bg-white rounded-xl border border-gray-200 p-6 hover:shadow-lg hover:border-blue-200 transition-all"
					>
						<div className="flex items-start gap-4">
							<div className="w-12 h-12 rounded-lg bg-blue-50 flex items-center justify-center flex-shrink-0">
								<Search className="w-6 h-6 text-blue-600" />
							</div>
							<div className="flex-1">
								<h2 className="text-lg font-semibold text-gray-900 group-hover:text-blue-600 transition-colors">
									公众号搜索
								</h2>
								<p className="text-sm text-gray-500 mt-1">
									搜索公众号、查看已缓存的公众号列表、浏览文章
								</p>
							</div>
							<ArrowRight className="w-5 h-5 text-gray-300 group-hover:text-blue-400 group-hover:translate-x-1 transition-all" />
						</div>
					</Link>

					{/* 文章列表 */}
					<Link 
						href="/articles"
						className="group bg-white rounded-xl border border-gray-200 p-6 hover:shadow-lg hover:border-orange-200 transition-all"
					>
						<div className="flex items-start gap-4">
							<div className="w-12 h-12 rounded-lg bg-orange-50 flex items-center justify-center flex-shrink-0">
								<Newspaper className="w-6 h-6 text-orange-600" />
							</div>
							<div className="flex-1">
								<h2 className="text-lg font-semibold text-gray-900 group-hover:text-orange-600 transition-colors">
									文章列表
								</h2>
								<p className="text-sm text-gray-500 mt-1">
									浏览所有文章、搜索、筛选、排序
								</p>
							</div>
							<ArrowRight className="w-5 h-5 text-gray-300 group-hover:text-orange-400 group-hover:translate-x-1 transition-all" />
						</div>
					</Link>

					{/* AI 洞察 */}
					<Link 
						href="/ai-insight"
						className="group bg-white rounded-xl border border-gray-200 p-6 hover:shadow-lg hover:border-purple-200 transition-all"
					>
						<div className="flex items-start gap-4">
							<div className="w-12 h-12 rounded-lg bg-purple-50 flex items-center justify-center flex-shrink-0">
								<Sparkles className="w-6 h-6 text-purple-600" />
							</div>
							<div className="flex-1">
								<h2 className="text-lg font-semibold text-gray-900 group-hover:text-purple-600 transition-colors">
									AI 洞察
								</h2>
								<p className="text-sm text-gray-500 mt-1">
									基于文章生成 AI 洞察文章、智能分析
								</p>
							</div>
							<ArrowRight className="w-5 h-5 text-gray-300 group-hover:text-purple-400 group-hover:translate-x-1 transition-all" />
						</div>
					</Link>

					{/* 我的空间 */}
					<Link 
						href="/me"
						className="group bg-white rounded-xl border border-gray-200 p-6 hover:shadow-lg hover:border-emerald-200 transition-all"
					>
						<div className="flex items-start gap-4">
							<div className="w-12 h-12 rounded-lg bg-emerald-50 flex items-center justify-center flex-shrink-0">
								<UserRound className="w-6 h-6 text-emerald-600" />
							</div>
							<div className="flex-1">
								<h2 className="text-lg font-semibold text-gray-900 group-hover:text-emerald-600 transition-colors">
									我的空间
								</h2>
								<p className="text-sm text-gray-500 mt-1">
									查看登录状态、个人收藏、监听和自己修改过的文章
								</p>
							</div>
							<ArrowRight className="w-5 h-5 text-gray-300 group-hover:text-emerald-400 group-hover:translate-x-1 transition-all" />
						</div>
					</Link>

					{/* 后台管理 */}
					<Link 
						href="/admin"
						className="group bg-white rounded-xl border border-gray-200 p-6 hover:shadow-lg hover:border-indigo-200 transition-all"
					>
						<div className="flex items-start gap-4">
							<div className="w-12 h-12 rounded-lg bg-indigo-50 flex items-center justify-center flex-shrink-0">
								<Settings className="w-6 h-6 text-indigo-600" />
							</div>
							<div className="flex-1">
								<h2 className="text-lg font-semibold text-gray-900 group-hover:text-indigo-600 transition-colors">
									管理员后台
								</h2>
								<p className="text-sm text-gray-500 mt-1">
									系统级账号配置、请求日志、统计分析、任务队列
								</p>
							</div>
							<ArrowRight className="w-5 h-5 text-gray-300 group-hover:text-indigo-400 group-hover:translate-x-1 transition-all" />
						</div>
					</Link>

					{/* API 调用 */}
					<Link 
						href="/api-docs"
						className="group bg-white rounded-xl border border-gray-200 p-6 hover:shadow-lg hover:border-green-200 transition-all"
					>
						<div className="flex items-start gap-4">
							<div className="w-12 h-12 rounded-lg bg-green-50 flex items-center justify-center flex-shrink-0">
								<Code className="w-6 h-6 text-green-600" />
							</div>
							<div className="flex-1">
								<h2 className="text-lg font-semibold text-gray-900 group-hover:text-green-600 transition-colors">
									API 调用
								</h2>
								<p className="text-sm text-gray-500 mt-1">
									查看 API 文档、在线测试、代码示例
								</p>
							</div>
							<ArrowRight className="w-5 h-5 text-gray-300 group-hover:text-green-400 group-hover:translate-x-1 transition-all" />
						</div>
					</Link>
				</div>
			</div>

			{/* Footer */}
			<div className="max-w-4xl mx-auto px-4 py-8 text-center text-sm text-gray-400">
				<p>微信公众号文章管理系统</p>
				<p className="mt-1">系统版本：{buildTime}</p>
			</div>
		</div>
	);
}
