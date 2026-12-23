'use client';

import { useState, useEffect, Suspense, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
	ArrowLeft,
	ExternalLink,
	RefreshCw,
	Loader2,
	AlertCircle,
	CheckCircle,
	Download,
	MoreVertical,
	Bell,
	BellOff,
	Star,
	LogIn,
	LogOut,
} from 'lucide-react';
import { stripHtmlTags } from '@/lib/utils';
import { ArticleCard, ArticleCardSkeleton, getProxyImageUrl, formatRelativeTime } from '@/components/article-card';

interface Article {
	id: number;
	appmsgid?: string;
	title: string;
	cover: string;
	link: string;
	digest: string;
	authorName: string;
	createTime: string;
	isDeleted: boolean;
	publishType?: number;
	readCount?: number;
	likeCount?: number;
	position?: string;
	articleIndex?: number;
	hasContent?: boolean;
}


function OfficialAccountPageContent() {
	const params = useParams();
	const searchParams = useSearchParams();
	const fakeid = params.fakeid as string;

	const [articles, setArticles] = useState<Article[]>([]);
	const [loading, setLoading] = useState(true);
	const [accountInfo, setAccountInfo] = useState<{
		nickname: string;
		roundHeadImg: string;
		signature: string;
	} | null>(null);
	const [isBackgroundSyncing, setIsBackgroundSyncing] = useState(false);
	const [freqControlError, setFreqControlError] = useState(false);
	const [noAccountError, setNoAccountError] = useState(false);
	const [thirdPartySource, setThirdPartySource] = useState(false); // 第三方数据源标识
	const [syncErrorMessage, setSyncErrorMessage] = useState<string | null>(null); // 同步错误信息
	const [newCount, setNewCount] = useState(0);
	const [wechatArticleCount, setWechatArticleCount] = useState<number>(0);
	const [cachedCount, setCachedCount] = useState<number>(0);
	const [currentPage, setCurrentPage] = useState<number>(1);
	const [pageInputValue, setPageInputValue] = useState<string>("1"); // 页码输入框值
	const [pageLoading, setPageLoading] = useState<boolean>(false);
	const [syncingPage, setSyncingPage] = useState<boolean>(false); // 同步本页状态
	const [fetchingContent, setFetchingContent] = useState<boolean>(false); // 拉取本页内容状态
	const [fetchResult, setFetchResult] = useState<{ success: number; failed: number; skipped: number } | null>(null);
	const [monitorEnabled, setMonitorEnabled] = useState<boolean>(false);
	const [monitorInterval, setMonitorInterval] = useState<number | null>(null);
	const [listenerCount, setListenerCount] = useState<number>(0);
	const [favoriteEnabled, setFavoriteEnabled] = useState<boolean>(false);
	const [monitorLoading, setMonitorLoading] = useState<boolean>(false);
	const [favoriteLoading, setFavoriteLoading] = useState<boolean>(false);
	const [currentUser, setCurrentUser] = useState<{ displayName?: string | null; email?: string | null; username?: string | null } | null>(null);
	const pageSize = 20;
	const hasLoadedRef = useRef(false);

	// 加载文章
	const loadArticles = async (syncCurrentPage: boolean = false, pageOverride?: number) => {
		if (syncCurrentPage) {
			setSyncingPage(true);
		}
		setFreqControlError(false);
		setNoAccountError(false);
		setSyncErrorMessage(null);

		const targetPage = pageOverride ?? currentPage;

		try {
			let url = `/api/official-accounts/${fakeid}/articles?page=${targetPage}`;
			if (syncCurrentPage) {
				url += '&syncPage=true';
			}

			const res = await fetch(url);
			const data = await res.json();

			if (data.success) {
				setArticles(data.data || []);
				if (syncCurrentPage) {
					setNewCount(data.newCount || 0);
				}
				if (data.isSyncing) {
					setIsBackgroundSyncing(true);
				}
				if (data.account) {
					setAccountInfo({
						nickname: data.account.nickname,
						roundHeadImg: data.account.roundHeadImg,
						signature: data.account.signature,
					});
				}
				if (data.pagination?.wechatTotal) {
					setWechatArticleCount(data.pagination.wechatTotal);
				}
				if (data.cachedCount !== undefined) {
					setCachedCount(data.cachedCount);
				}
				if (data.noAccount) {
					setNoAccountError(true);
					if (data.message?.includes('第三方')) {
						setThirdPartySource(true);
					}
				}
				if (data.syncError) {
					setSyncErrorMessage(data.message || null);
				}
			} else {
				if (data.syncError === 'FREQ_CONTROL') {
					setFreqControlError(true);
				}
				if (data.noAccount) {
					setNoAccountError(true);
					if (data.message?.includes('第三方')) {
						setThirdPartySource(true);
					}
				}
				if (data.message) {
					setSyncErrorMessage(data.message);
				}
			}
		} catch (error) {
			console.error('加载文章失败:', error);
		}

		setLoading(false);
		setSyncingPage(false);
	};

	useEffect(() => {
		if (fakeid && !hasLoadedRef.current) {
			hasLoadedRef.current = true;
			loadAuthStatus();
			loadArticles();
			setTimeout(() => loadMonitorStatus(), 500);
		}
	}, [fakeid]);

	const loginUrl = () => `/api/auth/login?next=${encodeURIComponent(`/gzh/${fakeid}`)}`;

	const loadAuthStatus = async () => {
		try {
			const response = await fetch('/api/auth/me');
			const data = await response.json();
			setCurrentUser(data.authenticated ? data.user : null);
		} catch (error) {
			console.error('加载登录状态失败:', error);
		}
	};

	// 格式化时间
	const formatDate = (dateStr: string) => {
		if (!dateStr) return '';
		const date = new Date(dateStr);
		return date.toLocaleDateString('zh-CN', {
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
		});
	};

	// 格式化监听间隔
	const formatMonitorInterval = (minutes: number | null): string => {
		if (!minutes) return '';
		if (minutes > 99) {
			const hours = (minutes / 60).toFixed(1);
			return `${hours}小时`;
		}
		return `${minutes}分`;
	};


	// 总页数只用本地缓存数计算
	const totalPages = Math.ceil(cachedCount / pageSize) || 1;
	// 微信是否还有更多未同步的文章
	const hasMoreOnWechat = wechatArticleCount > cachedCount;

	// 翻页处理（仅在缓存范围内翻页）
	const handlePageChange = async (page: number) => {
		if (page < 1 || page === currentPage) return;

		setCurrentPage(page);
		setPageInputValue(String(page));
		setPageLoading(true);

		try {
			const res = await fetch(`/api/official-accounts/${fakeid}/articles?page=${page}`);
			const data = await res.json();

			if (data.success) {
				setArticles(data.data || []);
				if (data.pagination?.wechatTotal) {
					setWechatArticleCount(data.pagination.wechatTotal);
				}
				if (data.cachedCount !== undefined) {
					setCachedCount(data.cachedCount);
				}
			}
		} catch (error) {
			console.error('加载页面失败:', error);
		}

		setPageLoading(false);
	};

	// 加载更多：服务端基于 synced_article_count 决定从微信哪里开始拉
	const handleLoadMore = async () => {
		setPageLoading(true);

		try {
			const res = await fetch(
				`/api/official-accounts/${fakeid}/articles?loadMore=true`
			);
			const data = await res.json();

			if (data.success) {
				setArticles(data.data || []);
				if (data.pagination?.wechatTotal) {
					setWechatArticleCount(data.pagination.wechatTotal);
				}
				if (data.cachedCount !== undefined) {
					setCachedCount(data.cachedCount);
				}
				// 跳到服务端返回的页码
				if (data.pagination?.page) {
					setCurrentPage(data.pagination.page);
					setPageInputValue(String(data.pagination.page));
				}
			}
		} catch (error) {
			console.error('加载更多失败:', error);
		}

		setPageLoading(false);
	};

	// 加载监听状态
	const loadMonitorStatus = async () => {
		try {
			const response = await fetch(`/api/official-accounts/${fakeid}/monitor`);
			const data = await response.json();
			
			if (data.success) {
				setMonitorEnabled(data.data.user_monitoring || false);
				setFavoriteEnabled(data.data.user_favorite || false);
				setMonitorInterval(data.data.monitor_interval || null);
				setListenerCount(data.data.listener_count || 0);
			}
		} catch (error) {
			console.error('加载监听状态失败:', error);
		}
	};

	// 切换监听状态
	const toggleMonitor = async () => {
		if (!currentUser) {
			window.location.href = loginUrl();
			return;
		}
		setMonitorLoading(true);
		try {
			const response = await fetch(`/api/official-accounts/${fakeid}/monitor`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ enabled: !monitorEnabled }),
			});
			
			const data = await response.json();
			
			if (data.success) {
				setMonitorEnabled(!monitorEnabled);
				setMonitorInterval(data.data?.monitor_interval || data.monitorInterval);
				setListenerCount(data.data?.listener_count || 0);
			} else {
				alert('操作失败: ' + (data.error || '未知错误'));
			}
		} catch (error) {
			console.error('切换监听失败:', error);
			alert('操作失败');
		} finally {
			setMonitorLoading(false);
		}
	};

	// 切换收藏状态
	const toggleFavorite = async () => {
		if (!currentUser) {
			window.location.href = loginUrl();
			return;
		}
		setFavoriteLoading(true);
		try {
			const response = await fetch(`/api/user/official-accounts/${fakeid}`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ isFavorite: !favoriteEnabled }),
			});
			const data = await response.json();
			if (data.success) {
				setFavoriteEnabled(data.data.isFavorite || false);
				setMonitorEnabled(data.data.isMonitoring || false);
				setListenerCount(data.data.listenerCount || 0);
			} else {
				alert('操作失败: ' + (data.error || '未知错误'));
			}
		} catch (error) {
			console.error('切换收藏失败:', error);
			alert('操作失败');
		} finally {
			setFavoriteLoading(false);
		}
	};

	const logout = async () => {
		await fetch(`/api/auth/logout?next=${encodeURIComponent(`/gzh/${fakeid}`)}`, { method: 'POST' });
		window.location.reload();
	};


	// 拉取本页内容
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

	return (
		<div className="min-h-screen bg-gray-50">
			{/* 顶部导航 */}
			<header className="bg-white border-b sticky top-0 z-10">
				<div className="max-w-4xl mx-auto px-4 py-3">
					<div className="flex items-center justify-between">
						<Link href="/gzh">
							<Button variant="ghost" size="sm">
								<ArrowLeft className="w-4 h-4 mr-2" />
								返回列表
							</Button>
						</Link>
						
						{/* 手机端：下拉菜单 */}
						<div className="sm:hidden">
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant="outline" size="sm">
										<MoreVertical className="w-4 h-4" />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end">
									<DropdownMenuItem
										onClick={toggleFavorite}
										disabled={favoriteLoading}
									>
										<Star className={`w-4 h-4 mr-2 ${favoriteEnabled ? 'fill-current' : ''}`} />
										{favoriteEnabled ? '取消收藏' : '收藏公众号'}
									</DropdownMenuItem>
									<DropdownMenuItem 
										onClick={toggleMonitor}
										disabled={monitorLoading}
									>
										{monitorLoading ? (
											<Loader2 className="w-4 h-4 mr-2 animate-spin" />
										) : monitorEnabled ? (
											<BellOff className="w-4 h-4 mr-2" />
										) : (
											<Bell className="w-4 h-4 mr-2" />
										)}
										{monitorLoading ? '处理中...' : monitorEnabled ? '关闭我的监听' : '开启我的监听'}
									</DropdownMenuItem>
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
									<DropdownMenuItem
										onClick={() => loadArticles(true)}
										disabled={syncingPage}
									>
										<RefreshCw className={`w-4 h-4 mr-2 ${syncingPage ? 'animate-spin' : ''}`} />
										{syncingPage ? '同步中...' : '同步本页'}
									</DropdownMenuItem>
									<DropdownMenuItem
										onClick={() => { setCurrentPage(1); setPageInputValue('1'); loadArticles(true, 1); }}
										disabled={syncingPage}
									>
										<RefreshCw className={`w-4 h-4 mr-2 ${syncingPage ? 'animate-spin' : ''}`} />
										{syncingPage ? '同步中...' : '同步最新'}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</div>
						
						{/* 电脑端：按钮组 */}
						<div className="hidden sm:flex items-center gap-2">
							{currentUser ? (
								<Button variant="ghost" size="sm" onClick={logout}>
									<LogOut className="w-4 h-4 mr-2" />
									{currentUser.displayName || currentUser.username || currentUser.email || '已登录'}
								</Button>
							) : (
								<Link href={loginUrl()}>
									<Button variant="outline" size="sm">
										<LogIn className="w-4 h-4 mr-2" />
										登录
									</Button>
								</Link>
							)}
							<Button
								variant={favoriteEnabled ? "default" : "outline"}
								size="sm"
								onClick={toggleFavorite}
								disabled={favoriteLoading}
							>
								{favoriteLoading ? (
									<Loader2 className="w-4 h-4 mr-2 animate-spin" />
								) : (
									<Star className={`w-4 h-4 mr-2 ${favoriteEnabled ? 'fill-current' : ''}`} />
								)}
								{favoriteLoading ? '处理中...' : favoriteEnabled ? '已收藏' : '收藏'}
							</Button>
							<Button
								variant={monitorEnabled ? "default" : "outline"}
								size="sm"
								onClick={toggleMonitor}
								disabled={monitorLoading}
							>
								{monitorLoading ? (
									<Loader2 className="w-4 h-4 mr-2 animate-spin" />
								) : monitorEnabled ? (
									<BellOff className="w-4 h-4 mr-2" />
								) : (
									<Bell className="w-4 h-4 mr-2" />
								)}
								{monitorLoading ? '处理中...' : monitorEnabled ? `我的监听(${formatMonitorInterval(monitorInterval)})` : '监听'}
							</Button>
							<Button
								variant="outline"
								size="sm"
								onClick={handleFetchPageContent}
								disabled={fetchingContent || articles.length === 0}
							>
								{fetchingContent ? (
									<Loader2 className="w-4 h-4 mr-2 animate-spin" />
								) : (
									<Download className="w-4 h-4 mr-2" />
								)}
								{fetchingContent ? '拉取中...' : '拉取本页内容'}
							</Button>
							<Button
								variant="outline"
								size="sm"
								onClick={() => loadArticles(true)}
								disabled={syncingPage}
							>
								<RefreshCw className={`w-4 h-4 mr-2 ${syncingPage ? 'animate-spin' : ''}`} />
								{syncingPage ? '同步中...' : '同步本页'}
							</Button>
							<Button
								variant="outline"
								size="sm"
								onClick={() => { setCurrentPage(1); setPageInputValue('1'); loadArticles(true, 1); }}
								disabled={syncingPage}
							>
								<RefreshCw className={`w-4 h-4 mr-2 ${syncingPage ? 'animate-spin' : ''}`} />
								{syncingPage ? '同步中...' : '同步最新'}
							</Button>
						</div>
					</div>
				</div>
			</header>

			{/* 公众号信息 */}
			{accountInfo && (
				<div className="bg-white border-b">
					<div className="max-w-4xl mx-auto px-4 py-4">
						<div className="flex items-center gap-3">
							{accountInfo.roundHeadImg && (
								<img
									src={getProxyImageUrl(accountInfo.roundHeadImg) || ''}
									alt={accountInfo.nickname}
									className="w-12 h-12 rounded-full flex-shrink-0"
								/>
							)}
							<h1 className="text-lg font-semibold">{accountInfo.nickname}</h1>
						</div>
						{accountInfo.signature && (
							<p className="text-sm text-gray-500 mt-2">
								{accountInfo.signature}
							</p>
						)}
						<div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
							<span>{favoriteEnabled ? '已加入我的收藏' : '未收藏'}</span>
							<span>·</span>
							<span>{monitorEnabled ? '我正在监听' : '我未监听'}</span>
							{listenerCount > 0 && (
								<>
									<span>·</span>
									<span>{listenerCount} 个用户正在监听，系统会保持监听</span>
								</>
							)}
						</div>
					</div>
				</div>
			)}

			<main className="max-w-4xl mx-auto px-4 py-4">
				{/* 提示信息 */}
				{freqControlError && (
					<div className="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg flex items-start gap-2">
						<AlertCircle className="w-5 h-5 text-yellow-600 flex-shrink-0 mt-0.5" />
						<div>
							<p className="text-yellow-800 text-sm font-medium">请求频繁</p>
							<p className="text-yellow-700 text-sm">请稍后再试</p>
						</div>
					</div>
				)}

				{noAccountError && (
					<div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-start gap-2">
						<AlertCircle className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
						<div>
							<p className="text-blue-800 text-sm font-medium">
								{thirdPartySource ? '暂不支持同步' : '无法获取最新内容'}
							</p>
							<p className="text-blue-700 text-sm">
								{thirdPartySource 
									? '该公众号来自第三方数据源，暂不支持同步微信文章' 
									: '账号配置失效，仅显示缓存文章'}
							</p>
						</div>
					</div>
				)}

					{syncErrorMessage && (
						<div className="mb-4 p-3 bg-orange-50 border border-orange-200 rounded-lg flex items-start gap-2">
							<AlertCircle className="w-5 h-5 text-orange-600 flex-shrink-0 mt-0.5" />
							<div>
								<p className="text-orange-800 text-sm font-medium">同步失败</p>
								<p className="text-orange-700 text-sm">{syncErrorMessage}</p>
							</div>
						</div>
					)}


				{isBackgroundSyncing && (
					<div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-2">
						<Loader2 className="w-4 h-4 animate-spin text-blue-600" />
						<span className="text-blue-800 text-sm">正在后台同步更多文章...</span>
					</div>
				)}

				{newCount > 0 && (
					<div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg flex items-center gap-2">
						<CheckCircle className="w-4 h-4 text-green-600" />
						<span className="text-green-800 text-sm">已同步 {newCount} 篇新文章</span>
					</div>
				)}

				{fetchResult && (
					<div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg flex items-center gap-2">
						<CheckCircle className="w-4 h-4 text-green-600" />
						<span className="text-green-800 text-sm">
							拉取完成：成功 {fetchResult.success} 篇，跳过 {fetchResult.skipped} 篇（已有内容），失败 {fetchResult.failed} 篇
						</span>
					</div>
				)}

				{/* 同步进度提示 */}
				{wechatArticleCount > cachedCount && cachedCount > 0 && (
					<div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-2">
						<AlertCircle className="w-4 h-4 text-blue-600" />
						<span className="text-blue-800 text-sm">
							已缓存 {cachedCount} / {wechatArticleCount} 篇文章
						</span>
					</div>
				)}

				{/* 文章列表 */}
				{loading ? (
					<div className="space-y-4">
						{[...Array(5)].map((_, i) => (
							<ArticleCardSkeleton key={i} />
						))}
					</div>
				) : articles.length === 0 ? (
					<div className="text-center py-12 text-gray-500">
						<p className="text-blue-500">{pageLoading ? "正在从微信加载..." : "该页暂无文章"}</p>
					</div>
				) : (
					<div className="space-y-4">
						{articles.map((article) => (
							<ArticleCard
								key={article.id}
								article={{
									appmsgid: article.appmsgid || String(article.id),
									fakeid: fakeid,
									title: article.title,
									cover: article.cover,
									digest: article.digest,
									author_name: article.authorName,
									create_time: article.createTime,
									position: article.articleIndex,
									read_count: article.readCount,
									like_count: article.likeCount,
									hasContent: article.hasContent,
								}}
								showOfficialAccount={false}
								showReadData={true}
							/>
						))}
					</div>
				)}

				
			
				{/* 分页 - 当有多页或有未同步文章时显示 */}
				{(totalPages > 1 || (wechatArticleCount > cachedCount && cachedCount > 0)) && (
					<div className="flex justify-center items-center gap-2 py-6">
						<Button
							variant="outline"
							size="sm"
							onClick={() => handlePageChange(1)}
							disabled={currentPage === 1}
						>
							首页
						</Button>
						<Button
							variant="outline"
							size="sm"
							onClick={() => handlePageChange(currentPage - 1)}
							disabled={currentPage === 1}
						>
							上一页
						</Button>
						<span className="text-sm text-gray-600 flex items-center gap-1">
						<Input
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
									if (num >= 1 && num <= totalPages && num !== currentPage) {
										handlePageChange(num);
									} else {
										setPageInputValue(String(currentPage));
									}
								}
							}}
								onBlur={() => {
									const num = parseInt(pageInputValue, 10);
									if (num >= 1 && num <= totalPages && num !== currentPage) {
										handlePageChange(num);
									} else {
										setPageInputValue(String(currentPage));
									}
								}}
							className="w-14 h-7 text-center text-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
						/>
							/ {totalPages} 页
						</span>
						{currentPage >= totalPages && hasMoreOnWechat ? (
							<Button
								variant="outline"
								size="sm"
								onClick={handleLoadMore}
								disabled={pageLoading}
							>
								{pageLoading ? '加载中...' : '加载更多'}
							</Button>
						) : (
							<Button
								variant="outline"
								size="sm"
								onClick={() => handlePageChange(currentPage + 1)}
								disabled={currentPage >= totalPages}
							>
								下一页
							</Button>
						)}
						<Button
							variant="outline"
							size="sm"
							onClick={() => handlePageChange(totalPages)}
							disabled={currentPage === totalPages}
						>
							末页
						</Button>
					</div>
				)}
</main>
		</div>
	);
}

export default function OfficialAccountPage() {
	return (
		<Suspense fallback={<div className="min-h-screen bg-gray-50 flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-gray-400" /></div>}>
			<OfficialAccountPageContent />
		</Suspense>
	);
}
