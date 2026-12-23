'use client';

import { useState, useEffect, Suspense, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
	Search,
	RefreshCw,
	AlertCircle,
	ArrowUpDown,
	ArrowUp,
	ArrowDown,
	Filter,
	Loader2,
} from 'lucide-react';
import { 
	OfficialAccountCard, 
	OfficialAccountCardSkeleton,
	OfficialAccountCardData 
} from '@/components/official-account-card';
import { PageHeader } from '@/components/page-header';

interface Pagination {
	page: number;
	pageSize: number;
	total: number;
	totalPages: number;
}

// 缓存相关常量
const ACCOUNTS_CACHE_KEY = 'oa_accounts_list';
const CACHE_DURATION = 5 * 60 * 1000; // 5 分钟缓存有效期

interface AccountsCacheData {
	accounts: OfficialAccountCardData[];
	pagination: Pagination;
	articleStats: { totalSyncedArticles: number; totalWechatArticles: number };
	params: {
		sortBy: string;
		sortOrder: string;
		filterType: string;
		filterVerify: string;
	};
	timestamp: number;
}

// 获取公众号列表缓存
function getAccountsCache(): AccountsCacheData | null {
	if (typeof window === 'undefined') return null;
	try {
		const cached = localStorage.getItem(ACCOUNTS_CACHE_KEY);
		if (cached) {
			const data = JSON.parse(cached) as AccountsCacheData;
			if (Date.now() - data.timestamp < CACHE_DURATION) {
				return data;
			}
		}
	} catch (e) {
		console.error('读取缓存失败:', e);
	}
	return null;
}

// 保存公众号列表缓存
function setAccountsCache(
	accounts: OfficialAccountCardData[],
	pagination: Pagination,
	articleStats: { totalSyncedArticles: number; totalWechatArticles: number },
	params: { sortBy: string; sortOrder: string; filterType: string; filterVerify: string }
) {
	if (typeof window === 'undefined') return;
	try {
		const data: AccountsCacheData = {
			accounts,
			pagination,
			articleStats,
			params,
			timestamp: Date.now(),
		};
		localStorage.setItem(ACCOUNTS_CACHE_KEY, JSON.stringify(data));
	} catch (e) {
		console.error('保存缓存失败:', e);
	}
}

export default function OfficialAccountsPage() {
	return (
		<Suspense fallback={
			<div className="min-h-screen bg-gray-50 flex items-center justify-center">
				<Loader2 className="w-8 h-8 animate-spin text-gray-400" />
			</div>
		}>
			<OfficialAccountsContent />
		</Suspense>
	);
}

function OfficialAccountsContent() {
	const searchParams = useSearchParams();

	// 状态
	const [allAccounts, setAllAccounts] = useState<OfficialAccountCardData[]>([]);
	const [loading, setLoading] = useState(true);
	const [pagination, setPagination] = useState<Pagination>({ page: 1, pageSize: 12, total: 0, totalPages: 0 });
	const [pageInputValue, setPageInputValue] = useState<string>("1"); // 页码输入框值
	const [articleStats, setArticleStats] = useState({ totalSyncedArticles: 0, totalWechatArticles: 0 });
	
	// 搜索
	const [keyword, setKeyword] = useState(searchParams.get('q') || '');
	const [searchResults, setSearchResults] = useState<OfficialAccountCardData[]>([]);
	const [searching, setSearching] = useState(false);
	const [searchMessage, setSearchMessage] = useState('');
	const [source, setSource] = useState('');
	const [accountInvalid, setAccountInvalid] = useState(false);
	const [isSearchMode, setIsSearchMode] = useState(!!searchParams.get('q'));
	
	// 排序筛选 - 从 localStorage 读取用户偏好
	const [sortBy, setSortBy] = useState(() => {
		if (typeof window !== 'undefined') {
			return searchParams.get('sortBy') || localStorage.getItem('accounts_sortBy') || 'lastSyncedAt';
		}
		return searchParams.get('sortBy') || 'lastSyncedAt';
	});
	const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(() => {
		if (typeof window !== 'undefined') {
			return (searchParams.get('sortOrder') as 'asc' | 'desc') || localStorage.getItem('accounts_sortOrder') as 'asc' | 'desc' || 'desc';
		}
		return (searchParams.get('sortOrder') as 'asc' | 'desc') || 'desc';
	});
	const [filterType, setFilterType] = useState(searchParams.get('serviceType') || 'all');
	const [filterVerify, setFilterVerify] = useState(searchParams.get('verifyStatus') || 'all');
	const hasLoadedRef = useRef(false);
	
	// 保存排序偏好到 localStorage
	useEffect(() => {
		if (typeof window !== 'undefined') {
			localStorage.setItem('accounts_sortBy', sortBy);
			localStorage.setItem('accounts_sortOrder', sortOrder);
		}
	}, [sortBy, sortOrder]);
	
	// 加载公众号列表
	const loadAccounts = async (page: number, options?: { newSortBy?: string; newOrder?: 'asc' | 'desc'; newFilterType?: string; newFilterVerify?: string; delay?: number }) => {
		const actualSortBy = options?.newSortBy || sortBy;
		const actualOrder = options?.newOrder || sortOrder;
		const actualFilterType = options?.newFilterType || filterType;
		const actualFilterVerify = options?.newFilterVerify || filterVerify;

		// 检查缓存是否匹配当前参数
		const cached = getAccountsCache();
		if (cached && cached.params.sortBy === actualSortBy && cached.params.sortOrder === actualOrder && cached.params.filterType === actualFilterType && cached.params.filterVerify === actualFilterVerify) {
			setAllAccounts(cached.accounts);
			setPagination(cached.pagination);
			setArticleStats(cached.articleStats);
			setLoading(false);
			
			// 如果有延迟参数，延迟执行后台更新
			if (options?.delay) {
				setTimeout(async () => {
					try {
						const params = new URLSearchParams({
							page: page.toString(),
							pageSize: '12',
							sortBy: actualSortBy,
							sortOrder: actualOrder,
						});
						if (actualFilterType !== 'all') {
							params.set('serviceType', actualFilterType === 'subscription' ? '1' : '2');
						}
						if (actualFilterVerify !== 'all') {
							params.set('verifyStatus', actualFilterVerify === 'verified' ? '2' : '0');
						}

						const res = await fetch(`/api/official-accounts?${params}`);
						const data = await res.json();

						if (data.success) {
							const newAccounts = data.data || [];
							const newPagination = data.pagination || { page: 1, pageSize: 12, total: 0, totalPages: 0 };
							const newStats = {
								totalSyncedArticles: data.totalSyncedArticles || 0,
								totalWechatArticles: data.totalWechatArticles || 0,
							};
							
							// 只有数据有变化时才更新状态
							if (JSON.stringify(newAccounts) !== JSON.stringify(cached.accounts)) {
								setAllAccounts(newAccounts);
							}
							if (JSON.stringify(newPagination) !== JSON.stringify(cached.pagination)) {
								setPagination(newPagination);
								setPageInputValue(String(newPagination.page || page));
							}
							if (JSON.stringify(newStats) !== JSON.stringify(cached.articleStats)) {
								setArticleStats(newStats);
							}
							
							// 保存缓存（第一页才缓存）
							if (page === 1) {
								setAccountsCache(newAccounts, newPagination, newStats, {
									sortBy: actualSortBy,
									sortOrder: actualOrder,
									filterType: actualFilterType,
									filterVerify: actualFilterVerify,
								});
							}
						}
					} catch (error) {
						console.error('后台更新失败:', error);
					}
				}, options.delay);
				return;
			}
		} else {
			setLoading(true);
		}

		try {
			const params = new URLSearchParams({
				page: page.toString(),
				pageSize: '12',
				sortBy: actualSortBy,
				sortOrder: actualOrder,
			});
			if (actualFilterType !== 'all') {
				params.set('serviceType', actualFilterType === 'subscription' ? '1' : '2');
			}
			if (actualFilterVerify !== 'all') {
				params.set('verifyStatus', actualFilterVerify === 'verified' ? '2' : '0');
			}

			const res = await fetch(`/api/official-accounts?${params}`);
			const data = await res.json();

			if (data.success) {
				setAllAccounts(data.data || []);
				setPagination(data.pagination || { page: 1, pageSize: 12, total: 0, totalPages: 0 });
				setPageInputValue(String(data.pagination?.page || page));
				const stats = {
					totalSyncedArticles: data.totalSyncedArticles || 0,
					totalWechatArticles: data.totalWechatArticles || 0,
				};
				setArticleStats(stats);
				// 保存缓存（第一页才缓存）
				if (page === 1) {
					setAccountsCache(data.data || [], data.pagination || { page: 1, pageSize: 12, total: 0, totalPages: 0 }, stats, {
						sortBy: actualSortBy,
						sortOrder: actualOrder,
						filterType: actualFilterType,
						filterVerify: actualFilterVerify,
					});
				}
			}
		} catch (error) {
			console.error('加载失败:', error);
		}
		setLoading(false);
	};
	
	// 搜索
	const handleSearch = async (forceSync: boolean = false) => {
		if (!keyword.trim()) return;

		setSearching(true);
		setSearchMessage('');
		setAccountInvalid(false);

		try {
			const res = await fetch('/api/accounts/search', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({
					keyword: keyword.trim(),
					forceSync: forceSync,
					page: 1,
					pageSize: 20,
				}),
			});
			const data = await res.json();

			if (data.success) {
				setSearchResults(data.data || []);
				setIsSearchMode(true);
				setSource(data.source || '');
				if (data.data?.length > 0) {
					setSearchMessage(data.message || `找到 ${data.data.length} 个公众号`);
				} else {
					setSearchMessage('未找到相关公众号');
				}
				if (data.accountInvalid) setAccountInvalid(true);
			} else {
				// 搜索失败，也进入搜索模式显示错误信息
				setIsSearchMode(true);
				setSearchResults([]);
				setSource('');
				setSearchMessage(data.error || '搜索失败');
				setAccountInvalid(true);
			}
		} catch (error) {
			console.error('搜索失败:', error);
			setIsSearchMode(true);
			setSearchResults([]);
			setSearchMessage('网络错误，请稍后重试');
			setAccountInvalid(true);
		}
		setSearching(false);
	};
	
	// 清除搜索
	const handleClearSearch = () => {
		setKeyword('');
		setIsSearchMode(false);
		setSearchResults([]);
		setSearchMessage('');
	};
	
	
	// 初始化
	useEffect(() => {
		if (!hasLoadedRef.current) {
			hasLoadedRef.current = true;
			loadAccounts(1, { delay: 100 });
		}
	}, []);
	
	// 渲染
	const displayAccounts = isSearchMode ? searchResults : allAccounts;

	return (
		<div className="min-h-screen bg-gray-50 overflow-x-hidden">
			<PageHeader 
				title="公众号搜索"
				homeLabel="首页"
				rightContent={
					<div className="flex items-center gap-2 w-full sm:w-auto">
						<Input
							placeholder="输入关键词搜索..."
							value={keyword}
							onChange={(e) => setKeyword(e.target.value)}
							onKeyDown={(e) => { if (e.key === 'Enter') handleSearch(); }}
							className="flex-1 sm:w-48"
						/>
						{isSearchMode && (
							<Button variant="outline" size="sm" onClick={handleClearSearch}>取消</Button>
						)}
						<Button size="sm" onClick={() => handleSearch()} disabled={searching} aria-label="搜索公众号">
							{searching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
						</Button>
					</div>
				}
			/>

			{/* 搜索提示 */}
			{(searchMessage || accountInvalid) && isSearchMode && (
				<div className="max-w-4xl mx-auto px-4 pt-4">
					<div className={`p-3 rounded-lg text-sm flex items-center gap-2 ${
						accountInvalid ? 'bg-orange-50 text-orange-700' :
						source === 'cache' ? 'bg-blue-50 text-blue-700' : 'bg-gray-50 text-gray-700'
					}`}>
						{accountInvalid && <AlertCircle className="w-4 h-4 flex-shrink-0" />}
						<span>{searchMessage}</span>
						{source && (
							<Badge variant="outline" className="ml-auto">
								{source === 'api' ? '最新结果' : '缓存'}
							</Badge>
						)}
					</div>
				</div>
			)}

			{/* 公众号列表 */}
			<main className="max-w-4xl mx-auto px-4 py-6">
				{/* 排序筛选 */}
				{!isSearchMode && (
					<div className="mb-4 flex flex-wrap items-center gap-3 overflow-hidden">
						<div className="flex items-center gap-2">
							<ArrowUpDown className="w-4 h-4 text-gray-400" />
							<span className="text-sm text-gray-500">排序:</span>
							<select
								value={sortBy}
								onChange={(e) => { setSortBy(e.target.value); loadAccounts(1, { newSortBy: e.target.value }); }}
								className="text-sm border rounded px-2 py-1 bg-white"
							>
								<option value="lastSyncedAt">同步时间</option>
								<option value="lastArticleTime">最新文章</option>
								<option value="articleCount">已同步文章</option>
								<option value="contentCount">有内容文章</option>
								<option value="wechatArticleCount">全量文章</option>
								<option value="nickname">名称</option>
							</select>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 w-7 p-0"
								aria-label={sortOrder === 'desc' ? '切换为升序' : '切换为降序'}
								onClick={() => { const o = sortOrder === 'desc' ? 'asc' : 'desc'; setSortOrder(o); loadAccounts(1, { newOrder: o }); }}
							>
								{sortOrder === 'desc' ? <ArrowDown className="w-4 h-4" /> : <ArrowUp className="w-4 h-4" />}
							</Button>
						</div>
						<div className="hidden sm:block h-4 w-px bg-gray-200" />
						<div className="flex items-center gap-2">
							<Filter className="w-4 h-4 text-gray-400" />
							<span className="text-sm text-gray-500">类型:</span>
							<select value={filterType} onChange={(e) => { setFilterType(e.target.value); loadAccounts(1, { newFilterType: e.target.value }); }} className="text-sm border rounded px-2 py-1 bg-white">
								<option value="all">全部</option>
								<option value="subscription">订阅号</option>
								<option value="service">服务号</option>
							</select>
						</div>
						<div className="flex items-center gap-2">
							<span className="text-sm text-gray-500">认证:</span>
							<select value={filterVerify} onChange={(e) => { setFilterVerify(e.target.value); loadAccounts(1, { newFilterVerify: e.target.value }); }} className="text-sm border rounded px-2 py-1 bg-white">
								<option value="all">全部</option>
								<option value="verified">已认证</option>
								<option value="unverified">未认证</option>
							</select>
						</div>
					</div>
				)}

				{loading ? (
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
						{[...Array(6)].map((_, i) => (
							<OfficialAccountCardSkeleton key={i} />
						))}
					</div>
				) : displayAccounts.length === 0 ? (
					<div className="text-center py-12 text-gray-500">
						<p>{isSearchMode ? '未找到相关公众号' : '暂无缓存的公众号'}</p>
						{!isSearchMode && <p className="mt-2 text-sm">使用搜索功能添加公众号</p>}
					</div>
				) : (
					<>
						<div className="mb-4 text-sm text-gray-500">
							共 {isSearchMode ? displayAccounts.length : pagination.total} 个公众号
							{!isSearchMode && articleStats.totalSyncedArticles > 0 && (
								<span className="ml-2">· 已获取 <span className="font-medium text-gray-900">{articleStats.totalSyncedArticles.toLocaleString()}</span> 篇文章</span>
							)}
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
							{displayAccounts.map((account) => (
								<OfficialAccountCard 
									key={account.fakeid} 
									account={account} 
									showLink={true}
								/>
							))}
						</div>

						{/* 分页 */}
						{!isSearchMode && pagination.totalPages > 1 && (
							<div className="mt-6 flex flex-col sm:flex-row justify-center items-center gap-3">
								<div className="flex items-center justify-center gap-1 flex-wrap">
									<Button variant="outline" size="sm" onClick={() => loadAccounts(1)} disabled={pagination.page === 1} className="px-2">首页</Button>
									<Button variant="outline" size="sm" onClick={() => loadAccounts(pagination.page - 1)} disabled={pagination.page === 1} className="px-2">上一页</Button>
									<div className="flex items-center gap-2 px-2">
										<span className="text-sm text-gray-500">第</span>
										<input
											type="text"
											inputMode="numeric"
											pattern="[0-9]*"
											value={pageInputValue}
											onChange={(e) => {
												const value = e.target.value.replace(/[^0-9]/g, '');
												setPageInputValue(value);
											}}
											onKeyDown={(e) => {
												if (e.key === 'Enter') {
													const num = parseInt(pageInputValue, 10);
													if (num >= 1 && num <= pagination.totalPages && num !== pagination.page) {
														loadAccounts(num);
													}
												}
											}}
											onBlur={() => {
												const num = parseInt(pageInputValue, 10);
												if (num >= 1 && num <= pagination.totalPages && num !== pagination.page) {
													loadAccounts(num);
												} else {
													setPageInputValue(String(pagination.page));
												}
											}}
											className="w-14 h-8 text-center text-sm border rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
										/>
										<span className="text-sm text-gray-500">/ {pagination.totalPages} 页</span>
									</div>
									<Button variant="outline" size="sm" onClick={() => loadAccounts(pagination.page + 1)} disabled={pagination.page === pagination.totalPages} className="px-2">下一页</Button>
									<Button variant="outline" size="sm" onClick={() => loadAccounts(pagination.totalPages)} disabled={pagination.page === pagination.totalPages} className="px-2">末页</Button>
								</div>
							</div>
						)}
					</>
				)}
			</main>
		</div>
	);
}
