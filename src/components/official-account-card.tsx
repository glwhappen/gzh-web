'use client';

import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { 
	getProxyImageUrl, 
	formatRelativeTime 
} from './article-card';

// 公众号数据接口
export interface OfficialAccountCardData {
	fakeid: string;
	nickname: string;
	alias?: string;
	roundHeadImg?: string;
	signature?: string;
	serviceType: number;
	verifyStatus?: number;
	lastSyncedAt?: string | null;
	lastArticleTime?: string | null;
	articleCount?: number;
	contentCount?: number;
	wechatArticleCount?: number;
	syncedArticleCount?: number;
	// 大家拉数据
	fans?: string | number;
	avgTopRead?: string | number;
	avgTopPraise?: string | number;
	weekArticles?: string | number;
	mpFetchSum?: string | number;
	originalCount?: string | number;
	zhuti?: string;
	industry?: string;
	area?: string;
	dajialaIndex?: string | number;
	registerTime?: string;
	latestPublish?: string;
	avgReadnum?: string | number;
	avgPraise?: string | number;
}

interface OfficialAccountCardProps {
	account: OfficialAccountCardData;
	onClick?: (account: OfficialAccountCardData) => void;
	showLink?: boolean; // 是否显示为链接卡片（点击跳转到公众号文章列表）
}

// 公众号卡片内容组件
function AccountCardContent({ account }: { account: OfficialAccountCardData }) {
	return (
		<CardContent className="py-4">
			<div className="flex items-center gap-3">
				{/* 头像 */}
				{account.roundHeadImg ? (
					<img 
						src={getProxyImageUrl(account.roundHeadImg) || ''} 
						alt="" 
						className="w-12 h-12 rounded-full flex-shrink-0 object-cover bg-gray-100" 
					/>
				) : (
					<div className="w-12 h-12 rounded-full bg-gray-200 flex items-center justify-center text-gray-500 font-medium">
						{account.nickname?.charAt(0) || '?'}
					</div>
				)}
				
				{/* 信息区 */}
				<div className="flex-1 min-w-0">
					<h3 className="font-medium truncate">{account.nickname}</h3>
					{account.alias && (
						<p className="text-sm text-gray-500 truncate">微信号: {account.alias}</p>
					)}
					
					{/* 标签 */}
					<div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs">
						<span className="px-1.5 py-0.5 bg-gray-100 rounded text-gray-600">
							{account.serviceType === 1 ? '订阅号' : '服务号'}
						</span>
						{account.articleCount !== undefined && account.articleCount > 0 && (
							<span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 rounded">
								已同步{account.articleCount}
							</span>
						)}
						{account.contentCount !== undefined && account.contentCount > 0 && (
							<span className="px-1.5 py-0.5 bg-green-50 text-green-600 rounded">
								有内容{account.contentCount}
							</span>
						)}
						{account.wechatArticleCount !== undefined && account.wechatArticleCount !== null && (
							<span className="px-1.5 py-0.5 bg-gray-50 text-gray-500 rounded">
								共{account.wechatArticleCount}
							</span>
						)}
					</div>
					
					{/* 文章统计和更新时间 */}
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-xs text-gray-400">
						{account.lastArticleTime && (
							<span className="flex items-center gap-1">
								<span className="text-gray-300">发布</span>
								{formatRelativeTime(account.lastArticleTime)}
							</span>
						)}
						{account.lastSyncedAt && (
							<span className="flex items-center gap-1">
								<span className="text-gray-300">同步</span>
								{formatRelativeTime(account.lastSyncedAt)}
							</span>
						)}
					</div>
				</div>
			</div>
		</CardContent>
	);
}

// 公众号卡片组件
export function OfficialAccountCard({ account, onClick, showLink = false }: OfficialAccountCardProps) {
	// 如果是链接模式，包装成 Link
	if (showLink) {
		return (
			<Link href={`/gzh/${account.fakeid}`} className="block h-full" aria-label={`查看公众号：${account.nickname}`}>
				<Card className="cursor-pointer hover:shadow-md transition-shadow h-full gap-0 py-0">
					<AccountCardContent account={account} />
				</Card>
			</Link>
		);
	}

	// 如果有点击回调
	if (onClick) {
		return (
			<Card 
				className="cursor-pointer hover:shadow-md transition-shadow h-full gap-0 py-0" 
				onClick={() => onClick(account)}
			>
				<AccountCardContent account={account} />
			</Card>
		);
	}

	// 默认静态卡片
	return (
		<Card className="h-full gap-0 py-0">
			<AccountCardContent account={account} />
		</Card>
	);
}

// 公众号卡片骨架屏
export function OfficialAccountCardSkeleton() {
	return (
		<Card className="h-full gap-0 py-0">
			<CardContent className="py-4">
				<div className="flex items-center gap-3">
					<Skeleton className="w-12 h-12 rounded-full flex-shrink-0" />
					<div className="flex-1 space-y-2">
						<Skeleton className="h-5 w-32" />
						<Skeleton className="h-4 w-24" />
						<div className="flex gap-1.5">
							<Skeleton className="h-5 w-14" />
							<Skeleton className="h-5 w-16" />
						</div>
					</div>
				</div>
			</CardContent>
		</Card>
	);
}
