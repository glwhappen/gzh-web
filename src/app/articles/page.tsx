'use client';

import { useState, useEffect, Suspense, useRef, useCallback } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
	Search,
	ArrowUpDown,
	ArrowUp,
	ArrowDown,
	Loader2,
	FileText,
	X,
	Filter,
	Download,
	CheckCircle,
	MoreVertical,
} from 'lucide-react';
import { ArticleCard, ArticleCardSkeleton, formatRelativeTime } from '@/components/article-card';
import { PageHeader } from '@/components/page-header';

interface Article {
	appmsgid: string;
	fakeid: string;
	title: string;
	cover: string | null;
	link: string;
	digest: string | null;
	authorName: string | null;
	createTime: string | null;
	updateTime: string | null;
	hasContent: boolean;
	officialAccount: {
		nickname: string;
		roundHeadImg: string | null;
		alias: string | null;
	} | null;
}

interface Pagination {
	page: number;
	pageSize: number;
	total: number;
	totalPages: number;
	hasMore: boolean;
}

// 缓存相关常量
const ARTICLES_CACHE_KEY = 'articles_list';
const CACHE_DURATION = 5 * 60 * 1000; // 5 分钟缓存有效期

interface ArticlesCacheData {
	articles: Article[];
	pagination: Pagination;
	params: {
		keyword: string;
		sortBy: string;
		sortOrder: string;
		filters: {
			hasContent: boolean;
			today: boolean;
			recentDays: boolean;
			latestPerAccount: boolean;
		};
	};
	timestamp: number;
}

// 获取文章列表缓存
function getArticlesCache(): ArticlesCacheData | null {
	if (typeof window === 'undefined') return null;
	try {
		const cached = localStorage.getItem(ARTICLES_CACHE_KEY);
		if (cached) {
			const data = JSON.parse(cached) as ArticlesCacheData;
			if (Date.now() - data.timestamp < CACHE_DURATION) {
				return data;
			}
		}
	} catch (e) {
		console.error('读取缓存失败:', e);
	}
	return null;
}

// 保存文章列表缓存
function setArticlesCache(
	articles: Article[],
	pagination: Pagination,
	params: { 
		keyword: string; 
		sortBy: string; 
		sortOrder: string;
		filters: {
			hasContent: boolean;
			today: boolean;
			recentDays: boolean;
			latestPerAccount: boolean;
		};
	}
) {
	if (typeof window === 'undefined') return;
	try {
		const data: ArticlesCacheData = {
			articles,
			pagination,
			params,
			timestamp: Date.now(),
		};
		localStorage.setItem(ARTICLES_CACHE_KEY, JSON.stringify(data));
	} catch (e) {
		console.error('保存缓存失败:', e);
	}
}

export default function ArticlesPage() {
	return (
		<Suspense fallback={
			<div className="min-h-screen bg-gray-50 flex items-center justify-center">
				<Loader2 className="w-8 h-8 animate-spin text-gray-400" />
			</div>
		}>
			<ArticlesContent />
		</Suspense>
	);
}

function ArticlesContent() {
	const searchParams = useSearchParams();
	const router = useRouter();

	// 状态
	const [articles, setArticles] = useState<Article[]>([]);
	const [loading, setLoading] = useState(true);
	const [totalCount, setTotalCount] = useState(0); // 未筛选的总数
	const [pagination, setPagination] = useState<Pagination>({ 
		page: 1, 
		pageSize: 12, 
		total: 0, 
		totalPages: 0,
		hasMore: false 
	});
	
	// 搜索和排序
	const [keyword, setKeyword] = useState(searchParams.get('q') || '');
	const [searchInput, setSearchInput] = useState(searchParams.get('q') || '');
	const [sortBy, setSortBy] = useState(searchParams.get('sortBy') || 'createTime');
	const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(
		(searchParams.get('sortOrder') as 'asc' | 'desc') || 'desc'
	);
	
	// 过滤选项
	const [filterHasContent, setFilterHasContent] = useState(searchParams.get('hasContent') === 'true');
		const [filterNoContent, setFilterNoContent] = useState(searchParams.get('noContent') === 'true');
	const [filterToday, setFilterToday] = useState(searchParams.get('today') === 'true');
	const [filterRecentDays, setFilterRecentDays] = useState(searchParams.get('recentDays') === 'true');
	const [filterLatestPerAccount, setFilterLatestPerAccount] = useState(false);
	const hasLoadedRef = useRef(false);
	const isLoadingRef = useRef(false);

		// 拉取内容状态
		const [fetchingId, setFetchingId] = useState<string | null>(null);
		const [fetchingContent, setFetchingContent] = useState<boolean>(false); // 批量拉取本页内容状态
		const [fetchResult, setFetchResult] = useState<{ success: number; failed: number; skipped: number } | null>(null);

		// 拉取文章内容
		const handleFetchContent = async (appmsgid: string) => {
			setFetchingId(appmsgid);
			try {
				const response = await fetch(`/api/articles/${appmsgid}/refetch`, {
					method: 'POST',
				});
				if (response.ok) {
					// 刷新列表
					loadArticles(pagination.page, false);
				}
			} catch (error) {
				console.error('拉取内容失败:', error);
			} finally {
				setFetchingId(null);
			}
		};

		// 批量拉取本页内容
		const handleFetchPageContent = async () => {
			if (articles.length === 0) return;
			
			setFetchingContent(true);
			setFetchResult(null);
			
			try {
				const appmsgids = articles
					.filter(a => a.appmsgid)
					.map(a => a.appmsgid as string);
				
				if (appmsgids.length === 0) {
					alert('没有可拉取的文章');
					return;
				}
				
				const response = await fetch('/api/articles/batch-fetch-content', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ appmsgids })
				});
				
				const data = await response.json();
				
				if (data.success) {
					setFetchResult({
						success: data.results.success,
						failed: data.results.failed,
						skipped: data.results.skipped
					});
					
					// 5秒后清除提示
					setTimeout(() => setFetchResult(null), 5000);
					
					// 只更新成功拉取的文章的 hasContent 状态
					if (data.results.successAppmsgids && data.results.successAppmsgids.length > 0) {
						setArticles(prev => prev.map(article => {
							if (data.results.successAppmsgids.includes(article.appmsgid)) {
								return { ...article, hasContent: true };
							}
							return article;
						}));
					}
				} else {
					alert('拉取失败: ' + (data.error || '未知错误'));
				}
			} catch (error) {
				console.error('拉取内容失败:', error);
				alert('拉取内容时发生错误');
			} finally {
				setFetchingContent(false);
			}
		};

	// 防抖定时器
	const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

	// 防抖搜索（输入时触发）
	const debouncedSearch = useCallback((value: string) => {
		if (debounceTimerRef.current) {
			clearTimeout(debounceTimerRef.current);
		}
		debounceTimerRef.current = setTimeout(() => {
			setKeyword(value);
			const params = new URLSearchParams(window.location.search);
			if (value) {
				params.set('q', value);
			} else {
				params.delete('q');
			}
			params.set('page', '1');
			router.push(`/articles?${params.toString()}`);
		}, 500); // 500ms 防抖延迟
	}, [router]);

	// 从 URL 读取页码
	const pageFromUrl = parseInt(searchParams.get('page') || '1', 10);

	// 是否有过滤条件
	const hasFilters = filterHasContent || filterNoContent || filterToday || filterRecentDays || filterLatestPerAccount;

	// 加载文章列表
	const loadArticles = async (page: number, useCache = true, delayUpdate = false) => {
		// 尝试使用缓存（有过滤条件时不使用缓存）
		if (useCache && page === 1 && !keyword && !hasFilters) {
			const cached = getArticlesCache();
			if (cached && cached.params.sortBy === sortBy && cached.params.sortOrder === sortOrder) {
				setArticles(cached.articles);
				setPagination(cached.pagination);
				setLoading(false);
				
				// 如果需要延迟更新，延迟100ms后后台更新
				if (delayUpdate) {
					setTimeout(async () => {
						try {
							const params = new URLSearchParams();
							params.set('page', page.toString());
							params.set('pageSize', '12');
							params.set('sortBy', sortBy);
							params.set('sortOrder', sortOrder);

							const response = await fetch(`/api/articles/list?${params.toString()}`);
							const data = await response.json();

							if (!data.error) {
								const newArticles = data.articles;
								const newPagination = data.pagination;
								
								// 只有数据有变化时才更新状态
								if (JSON.stringify(newArticles) !== JSON.stringify(cached.articles)) {
									setArticles(newArticles);
								}
								if (JSON.stringify(newPagination) !== JSON.stringify(cached.pagination)) {
									setPagination(newPagination);
								}
								setTotalCount(data.totalCount || 0);
								
								// 缓存首页数据
								setArticlesCache(newArticles, newPagination, { 
									keyword, sortBy, sortOrder,
									filters: { hasContent: false, today: false, recentDays: false, latestPerAccount: false }
								});
							}
						} catch (error) {
							console.error('后台更新失败:', error);
						}
					}, 100);
				}
				return;
			}
		}
		
		setLoading(true);

		try {
			const params = new URLSearchParams();
			params.set('page', page.toString());
			params.set('pageSize', '12');
			params.set('sortBy', sortBy);
			params.set('sortOrder', sortOrder);
			if (keyword) {
				params.set('keyword', keyword);
			}
			// 添加过滤参数
			if (filterHasContent) {
				params.set('hasContent', 'true');
			}
			if (filterNoContent) {
				params.set('noContent', 'true');
			}
			if (filterToday) {
				params.set('today', 'true');
			}
			if (filterRecentDays) {
				params.set('recentDays', 'true');
			}
			if (filterLatestPerAccount) {
				params.set('latestPerAccount', 'true');
			}

			const response = await fetch(`/api/articles/list?${params.toString()}`);
			const data = await response.json();

			if (data.error) {
				console.error('加载文章失败:', data.error);
			} else {
				setArticles(data.articles);
				setPagination(data.pagination);
				setTotalCount(data.totalCount || 0);
				
				// 缓存首页数据（无过滤条件时）
				if (page === 1 && !keyword && !hasFilters) {
					setArticlesCache(data.articles, data.pagination, { 
						keyword, sortBy, sortOrder,
						filters: { hasContent: false, today: false, recentDays: false, latestPerAccount: false }
					});
				}
			}
		} catch (error) {
			console.error('加载文章失败:', error);
		} finally {
			setLoading(false);
		}
	};

	// 初始加载
	useEffect(() => {
		loadArticles(pageFromUrl, true, true);
	}, [pageFromUrl, sortBy, sortOrder, keyword, filterHasContent, filterNoContent, filterToday, filterRecentDays, filterLatestPerAccount]);

	// 组件卸载时清理防抖定时器
	useEffect(() => {
		return () => {
			if (debounceTimerRef.current) {
				clearTimeout(debounceTimerRef.current);
			}
		};
	}, []);

	// 更新 URL 参数
	const updateUrlParams = (updates: Record<string, string | null>) => {
		const params = new URLSearchParams(searchParams.toString());
		Object.entries(updates).forEach(([key, value]) => {
			if (value === null) {
				params.delete(key);
			} else {
				params.set(key, value);
			}
		});
		params.set('page', '1');
		router.push(`/articles?${params.toString()}`);
	};

	// 搜索（回车立即触发）
	const handleSearch = (e: React.FormEvent) => {
		e.preventDefault();
		// 清除防抖定时器，立即触发搜索
		if (debounceTimerRef.current) {
			clearTimeout(debounceTimerRef.current);
		}
		setKeyword(searchInput);
		updateUrlParams({ q: searchInput || null });
	};

	// 清除搜索
	const clearSearch = () => {
		// 清除防抖定时器
		if (debounceTimerRef.current) {
			clearTimeout(debounceTimerRef.current);
		}
		setSearchInput('');
		setKeyword('');
		updateUrlParams({ q: null });
	};

	// 切换排序
	const toggleSort = () => {
		const newOrder = sortOrder === 'desc' ? 'asc' : 'desc';
		setSortOrder(newOrder);
		updateUrlParams({ sortOrder: newOrder });
	};

	// 切换过滤
	const toggleFilter = (filter: 'hasContent' | 'noContent' | 'today' | 'recentDays' | 'latestPerAccount', value: boolean) => {
		if (filter === 'hasContent') {
			setFilterHasContent(value);
			// 互斥：选择有内容时清除无内容
			if (value) setFilterNoContent(false);
			updateUrlParams({ 
				[filter]: value ? 'true' : null,
				...(value && { noContent: null })
			});
		} else if (filter === 'noContent') {
			setFilterNoContent(value);
			// 互斥：选择无内容时清除有内容
			if (value) setFilterHasContent(false);
			updateUrlParams({ 
				[filter]: value ? 'true' : null,
				...(value && { hasContent: null })
			});
		} else if (filter === 'today') {
			setFilterToday(value);
			updateUrlParams({ [filter]: value ? 'true' : null });
		} else if (filter === 'recentDays') {
			setFilterRecentDays(value);
			updateUrlParams({ [filter]: value ? 'true' : null });
		} else {
			setFilterLatestPerAccount(value);
			updateUrlParams({ [filter]: value ? 'true' : null });
		}
	};

	// 清除所有过滤
	const clearFilters = () => {
		setFilterHasContent(false);
		setFilterNoContent(false);
		setFilterToday(false);
		setFilterRecentDays(false);
		setFilterLatestPerAccount(false);
		const params = new URLSearchParams(searchParams.toString());
		params.delete('hasContent');
		params.delete('noContent');
		params.delete('today');
		params.delete('recentDays');
		params.delete('latestPerAccount');
		params.set('page', '1');
		router.push(`/articles?${params.toString()}`);
	};

	// 分页跳转
	const goToPage = (page: number) => {
		const params = new URLSearchParams(searchParams.toString());
		params.set('page', page.toString());
		router.push(`/articles?${params.toString()}`);
	};

	return (
		<div className="min-h-screen bg-gray-50 overflow-x-hidden">
			<PageHeader 
				title="文章列表" 
				homeLabel="首页"
				rightContent={
					<form onSubmit={handleSearch} className="flex items-center gap-2 w-full sm:w-auto">
						<div className="relative flex-1 min-w-0">
							<Input
								type="text"
								placeholder="搜索文章标题..."
								value={searchInput}
								onChange={(e) => {
									setSearchInput(e.target.value);
									debouncedSearch(e.target.value);
								}}
								className="w-full sm:w-64 pr-8"
							/>
							{searchInput && (
								<button
									type="button"
									onClick={clearSearch}
									aria-label="清除文章搜索"
									className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
								>
									<X className="w-4 h-4" />
								</button>
							)}
						</div>
						<Button type="submit" size="sm" aria-label="搜索文章">
							<Search className="w-4 h-4" />
						</Button>
					</form>
				}
			/>

			{/* 主内容区 */}
			<main className="max-w-4xl mx-auto px-3 sm:px-4 py-4 sm:py-6">
				{/* 工具栏 */}
				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
					<div className="text-sm text-gray-500">
						{loading ? '加载中...' : (
							<>
								共 <span className="font-medium text-gray-700">{pagination.total}</span> 篇文章
								{hasFilters && totalCount > 0 && (
									<span className="text-gray-400">
										{' '}(筛选自 {totalCount} 篇)
									</span>
								)}
							</>
						)}
						{keyword && (
							<span>
								{' · 搜索"'}
								<span className="text-gray-700">{keyword}</span>
								{'"'}
								<button 
									onClick={clearSearch}
									className="ml-1 text-blue-500 hover:text-blue-600"
								>
									清除
								</button>
							</span>
						)}
						{hasFilters && (
							<button 
								onClick={clearFilters}
								className="ml-2 text-orange-500 hover:text-orange-600"
							>
								清除筛选
							</button>
						)}
					</div>
					
					<div className="flex items-center gap-2">
						{/* 手机端：下拉菜单 */}
						<div className="sm:hidden">
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant="outline" size="sm" aria-label="打开文章列表操作菜单">
										<MoreVertical className="w-4 h-4" />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end">
									<DropdownMenuItem 
										onClick={handleFetchPageContent}
										disabled={fetchingContent || articles.length === 0}
									>
										{fetchingContent ? (
											<Loader2 className="w-4 h-4 mr-2 animate-spin" />
										) : (
											<Download className="w-4 h-4 mr-2" />
										)}
										{fetchingContent ? '拉取中...' : '拉取本页内容'}
									</DropdownMenuItem>
									<DropdownMenuItem onClick={toggleSort}>
										<ArrowUpDown className="w-4 h-4 mr-2" />
										按时间排序
										{sortOrder === 'desc' ? <ArrowDown className="w-3 h-3 ml-1" /> : <ArrowUp className="w-3 h-3 ml-1" />}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</div>
						
						{/* 电脑端：按钮组 */}
						<div className="hidden sm:flex items-center gap-2">
							<Button 
								variant="outline" 
								size="sm" 
								onClick={handleFetchPageContent}
								disabled={fetchingContent || articles.length === 0}
								className="gap-1"
							>
								{fetchingContent ? (
									<Loader2 className="w-4 h-4 animate-spin" />
								) : (
									<Download className="w-4 h-4" />
								)}
								{fetchingContent ? '拉取中...' : '拉取本页内容'}
							</Button>
							<Button variant="outline" size="sm" onClick={toggleSort} className="gap-1">
								<ArrowUpDown className="w-4 h-4 mr-1" />
								按时间
								{sortOrder === 'desc' ? <ArrowDown className="w-3 h-3 ml-1" /> : <ArrowUp className="w-3 h-3 ml-1" />}
							</Button>
						</div>
					</div>
				</div>

				{/* 拉取结果提示 */}
				{fetchResult && (
					<div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg flex items-center gap-2">
						<CheckCircle className="w-4 h-4 text-green-600" />
						<span className="text-green-800 text-sm">
							拉取完成：成功 {fetchResult.success} 篇，跳过 {fetchResult.skipped} 篇（已有内容），失败 {fetchResult.failed} 篇
						</span>
					</div>
				)}

				{/* 过滤选项 */}
				<div className="flex flex-wrap items-center gap-2 sm:gap-4 mb-4 p-2 sm:p-3 bg-white rounded-lg border overflow-hidden">
					<div className="flex items-center gap-1 text-gray-500 shrink-0">
						<Filter className="w-4 h-4" />
						<span className="text-sm">筛选：</span>
					</div>
					<label className="flex items-center gap-1.5 cursor-pointer shrink-0">
						<Checkbox 
							checked={filterHasContent}
							onCheckedChange={(checked) => toggleFilter('hasContent', checked === true)}
						/>
						<span className="text-sm">只看有内容</span>
					</label>
					<label className="flex items-center gap-1.5 cursor-pointer shrink-0">
						<Checkbox 
							checked={filterNoContent}
							onCheckedChange={(checked) => toggleFilter('noContent', checked === true)}
						/>
						<span className="text-sm">只看无内容</span>
					</label>
					<label className="flex items-center gap-1.5 cursor-pointer shrink-0">
						<Checkbox 
							checked={filterToday}
							onCheckedChange={(checked) => toggleFilter('today', checked === true)}
						/>
						<span className="text-sm">今天文章</span>
					</label>
					<label className="flex items-center gap-1.5 cursor-pointer shrink-0">
						<Checkbox 
							checked={filterRecentDays}
							onCheckedChange={(checked) => toggleFilter('recentDays', checked === true)}
						/>
						<span className="text-sm">昨日至今</span>
					</label>
				</div>

				{/* 文章列表 */}
				{loading ? (
					<div className="space-y-4">
						{Array.from({ length: 6 }).map((_, i) => (
							<ArticleCardSkeleton key={i} />
						))}
					</div>
				) : articles.length === 0 ? (
					<div className="text-center py-16">
						<FileText className="w-12 h-12 text-gray-300 mx-auto mb-4" />
						<p className="text-gray-500">
							{keyword ? `没有找到包含"${keyword}"的文章` : '暂无文章'}
						</p>
						{(keyword || hasFilters) && (
							<div className="mt-2 space-x-2">
								{keyword && (
									<Button variant="link" onClick={clearSearch}>
										清除搜索
									</Button>
								)}
								{hasFilters && (
									<Button variant="link" onClick={clearFilters}>
										清除筛选
									</Button>
								)}
							</div>
						)}
					</div>
				) : (
					<div className="space-y-4">
						{articles.map((article) => (
							<ArticleCard 
								key={article.appmsgid} 
								article={article}
								showOfficialAccount={true}
							/>
						))}
					</div>
				)}

				{/* 分页 */}
				{pagination.totalPages > 1 && (
					<div className="flex justify-center items-center gap-2 mt-8 flex-wrap">
						<Button
							variant="outline"
							size="sm"
							onClick={() => goToPage(pagination.page - 1)}
							disabled={pagination.page <= 1}
						>
							上一页
						</Button>
						
						<div className="flex items-center gap-1">
							{Array.from({ length: Math.min(5, pagination.totalPages) }, (_, i) => {
								let pageNum: number;
								if (pagination.totalPages <= 5) {
									pageNum = i + 1;
								} else if (pagination.page <= 3) {
									pageNum = i + 1;
								} else if (pagination.page >= pagination.totalPages - 2) {
									pageNum = pagination.totalPages - 4 + i;
								} else {
									pageNum = pagination.page - 2 + i;
								}
								
								return (
									<Button
										key={pageNum}
										variant={pageNum === pagination.page ? 'default' : 'outline'}
										size="sm"
										onClick={() => goToPage(pageNum)}
									>
										{pageNum}
									</Button>
								);
							})}
						</div>
						
						<Button
							variant="outline"
							size="sm"
							onClick={() => goToPage(pagination.page + 1)}
							disabled={!pagination.hasMore}
						>
							下一页
						</Button>
						
						<span className="text-sm text-gray-500 ml-2">
							第 {pagination.page} / {pagination.totalPages} 页
						</span>
					</div>
				)}
			</main>
		</div>
	);
}
