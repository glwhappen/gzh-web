'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Calendar, User, FileText, Download, Loader2 } from 'lucide-react';

// 图片代理函数
export function getProxyImageUrl(url: string | null | undefined): string | null {
	if (!url) return null;
	const wechatDomains = [
		'mmbiz.qpic.cn',
		'wx.qlogo.cn',
		'mmecoa.qpic.cn',
		'mme.qpic.cn',
		'mmbiz.qlogo.cn',
	];
	const isWechatImage = wechatDomains.some(domain => url.includes(domain));
	if (isWechatImage) {
		return `/api/image-proxy?url=${encodeURIComponent(url)}`;
	}
	return url;
}

// 格式化相对时间
export function formatRelativeTime(dateStr: string | null | undefined): string {
	if (!dateStr) return '';
	
	const date = new Date(dateStr);
	const now = new Date();
	const diff = now.getTime() - date.getTime();
	
	const seconds = Math.floor(diff / 1000);
	const minutes = Math.floor(seconds / 60);
	const hours = Math.floor(minutes / 60);
	const days = Math.floor(hours / 24);
	const months = Math.floor(days / 30);
	const years = Math.floor(days / 365);
	
	if (seconds < 60) return '刚刚';
	if (minutes < 60) return `${minutes}分钟前`;
	if (hours < 24) return `${hours}小时前`;
	if (days < 7) return `${days}天前`;
	if (days < 30) return `${Math.floor(days / 7)}周前`;
	if (months < 12) return `${months}个月前`;
	return `${years}年前`;
}

export interface ArticleCardData {
	appmsgid: string;
	fakeid?: string;
	title: string;
	cover: string | null;
	link?: string;
	digest: string | null;
	authorName?: string | null;
	author_name?: string | null;
	createTime?: string | null;
	create_time?: string | null;
	position?: number;
	readCount?: number | null;
	read_count?: number | null;
	likeCount?: number | null;
	like_count?: number | null;
	hasContent?: boolean;
	officialAccount?: {
		nickname: string;
		roundHeadImg: string | null;
		alias?: string | null;
	} | null;
}

interface ArticleCardProps {
	article: ArticleCardData;
	/** 是否显示公众号信息，默认 true */
	showOfficialAccount?: boolean;
	/** 是否显示阅读数据，默认 false */
	showReadData?: boolean;
	/** 拉取内容回调，用于无内容的文章 */
	onFetchContent?: (appmsgid: string) => void;
	/** 正在拉取的文章 ID */
	fetchingId?: string | null;
}

export function ArticleCard({ article, showOfficialAccount = true, showReadData = false, onFetchContent, fetchingId }: ArticleCardProps) {
	const router = useRouter();
	// 统一处理字段名差异
	const authorName = article.authorName || article.author_name;
	const createTime = article.createTime || article.create_time;
	const readCount = article.readCount || article.read_count;
	const likeCount = article.likeCount || article.like_count;
	
	// 位置标签
	const positionLabels = ['头条', '次条', '三条', '四条', '五条', '六条', '七条', '八条'];
	const positionLabel = article.position !== undefined && article.position < positionLabels.length 
		? positionLabels[article.position] 
		: null;
	
	// 处理拉取内容点击
	const handleFetchContent = (e: React.MouseEvent) => {
		e.stopPropagation();
		e.preventDefault();
		if (onFetchContent && fetchingId !== article.appmsgid) {
			onFetchContent(article.appmsgid);
		}
	};

	const openArticle = () => {
		router.push(`/articles/${article.appmsgid}`);
	};

	const handleCardKeyDown = (e: React.KeyboardEvent) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			openArticle();
		}
	};

	return (
		<Card
			role="link"
			tabIndex={0}
			aria-label={`查看文章：${article.title}`}
			onClick={openArticle}
			onKeyDown={handleCardKeyDown}
			className="hover:shadow-md transition-shadow cursor-pointer h-full gap-0 py-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
		>
			<CardContent className="p-3 sm:p-4">
				<div className="flex gap-3 sm:gap-4 min-w-0">
					{/* 封面图 */}
					{article.cover && (
						/* eslint-disable-next-line @next/next/no-img-element */
						<img
							src={getProxyImageUrl(article.cover) || article.cover}
							alt=""
							className="w-20 h-14 sm:w-24 sm:h-16 object-cover rounded flex-shrink-0"
							onError={(e) => {
								e.currentTarget.style.display = 'none';
							}}
						/>
					)}
						<div className="flex-1 min-w-0">
							{/* 标题行 */}
							<div className="flex items-start gap-2 mb-1">
								{positionLabel && (
									<span className="text-xs bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded flex-shrink-0">
										{positionLabel}
									</span>
								)}
								<h3 className="text-sm sm:text-base font-medium text-gray-900 line-clamp-2 flex-1">
									{article.title}
								</h3>
								{/* 内容状态 */}
								{article.hasContent ? (
									<span title="已获取内容" className="flex-shrink-0">
										<FileText className="w-4 h-4 text-green-500 mt-0.5" />
									</span>
								) : onFetchContent ? (
									<button
										title={fetchingId === article.appmsgid ? "正在拉取..." : "点击拉取内容"}
										aria-label={fetchingId === article.appmsgid ? `正在拉取文章内容：${article.title}` : `拉取文章内容：${article.title}`}
										onClick={handleFetchContent}
										disabled={fetchingId === article.appmsgid}
										className="p-0.5 rounded hover:bg-gray-100 transition-colors cursor-pointer disabled:cursor-not-allowed flex-shrink-0"
									>
										{fetchingId === article.appmsgid ? (
											<Loader2 className="w-4 h-4 text-blue-500 animate-spin mt-0.5" />
										) : (
											<Download className="w-4 h-4 text-gray-400 hover:text-green-500 mt-0.5" />
										)}
									</button>
								) : (
									<span title="暂无内容" className="flex-shrink-0">
										<FileText className="w-4 h-4 text-gray-300 mt-0.5" />
									</span>
								)}
							</div>
							
							{/* 摘要 */}
							{article.digest && (
								<p className="text-xs sm:text-sm text-gray-500 line-clamp-1 mb-2">
									{article.digest}
								</p>
							)}
							
							{/* 元信息行 */}
							<div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-gray-400">
								{/* 公众号信息 */}
								{showOfficialAccount && article.officialAccount && (
									<Link 
										href={`/gzh/${article.fakeid}`}
										className="flex items-center gap-1 hover:text-blue-500 min-w-0"
										onClick={(e) => e.stopPropagation()}
										onKeyDown={(e) => e.stopPropagation()}
									>
										{article.officialAccount.roundHeadImg && (
											/* eslint-disable-next-line @next/next/no-img-element */
											<img
												src={getProxyImageUrl(article.officialAccount.roundHeadImg) || article.officialAccount.roundHeadImg}
												alt={article.officialAccount.nickname}
												className="w-4 h-4 rounded-full"
											/>
										)}
										<span className="truncate max-w-20">
											{article.officialAccount.nickname}
										</span>
									</Link>
								)}
								
								{/* 作者 */}
								{authorName && (
									<span className="flex items-center gap-1 min-w-0">
										<User className="w-3 h-3" />
										<span className="truncate max-w-16">{authorName}</span>
									</span>
								)}
								
								{/* 发布时间 */}
								{createTime && (
									<span className="flex items-center gap-1">
										<Calendar className="w-3 h-3" />
										{formatRelativeTime(createTime)}
									</span>
								)}
								
								{/* 阅读数据 */}
								{showReadData && (readCount || likeCount) && (
									<span className="flex items-center gap-2 text-gray-500">
										{readCount && <span>阅读 {readCount}</span>}
										{likeCount && <span>点赞 {likeCount}</span>}
									</span>
								)}
							</div>
					</div>
				</div>
			</CardContent>
		</Card>
	);
}

// 骨架屏组件
export function ArticleCardSkeleton() {
	return (
		<Card className="gap-0 py-0">
			<CardContent className="p-3 sm:p-4">
				<div className="flex gap-3 sm:gap-4">
					<div className="w-24 h-16 bg-gray-200 rounded animate-pulse flex-shrink-0" />
					<div className="flex-1 space-y-2">
						<div className="h-4 bg-gray-200 rounded animate-pulse w-3/4" />
						<div className="h-3 bg-gray-200 rounded animate-pulse w-1/2" />
						<div className="h-3 bg-gray-200 rounded animate-pulse w-1/3" />
					</div>
				</div>
			</CardContent>
		</Card>
	);
}
