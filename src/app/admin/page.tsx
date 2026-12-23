'use client';

import { useState, useEffect, Fragment, useCallback, Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from '@/components/ui/dialog';
import { 
	ArrowLeft, Plus, Trash2, Edit, RefreshCw, Check, X, Shield,
	Users, Activity, AlertTriangle, Clock, TrendingUp, BarChart3, Play, ListTodo, Sparkles
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';

interface Account {
	id: number;
	name: string;
	token: string;
	fingerprint: string | null;
	isValid: boolean;
	isDefault: boolean;
	lastUsedAt: string | null;
	createdAt: string;
	cookiePreview: string;
}

interface AccountApiResponse {
	id: number;
	name: string;
	token: string;
	fingerprint: string | null;
	is_valid: boolean | null;
	is_default: boolean | null;
	last_used_at: string | null;
	created_at: string;
	cookiePreview: string;
}

interface RequestLog {
	id: number;
	requestType: string;
	accountId: number | null;
	fakeid: string | null;
	keyword: string | null;
	accountName?: string | null;
	requestUrl: string | null;
	requestParams: string | null;
	responseStatus: number | null;
	wechatRetCode: number | null;
	wechatErrMsg: string | null;
	isSuccess: boolean;
	resultCount: number | null;
	durationMs: number | null;
	errorMessage: string | null;
	createdAt: string;
}

interface Stats {
	summary: {
		total: number;
		successCount: number;
		failCount: number;
		successRate: number;
		searchCount: number;
		articlesCount: number;
		freqControlCount: number;
		avgDuration: number;
	};
	dailyStats: Array<{ date: string; total: number; success: number; fail: number }>;
	hourlyDistribution: Array<{ hour: number; count: number }>;
	errorStats: Array<{ code: string; count: number }>;
}

type TabType = 'accounts' | 'logs' | 'stats' | 'cron' | 'tasks' | 'ai-config';

// 定时任务结果
interface CronResult {
  success: boolean;
  data?: {
    accountName: string;
    officialAccountName: string;
    fakeid: string;
    articlesFound: number;
    newArticles: number;
    durationMs: number;
  };
  error?: string;
}

// 任务队列
interface Task {
  id: number;
  taskType: string;
  priority: number;
  status: string;
  payload: Record<string, unknown>;
  baseUrl: string | null;
  pageIndex: number;
  pageTotal: number | null;
  retryCount: number;
  maxRetry: number;
  lastError: string | null;
  resultCount: number;
  relatedId: string | null;
  relatedType: string | null;
  requestUrl: string | null;
  requestMethod: string | null;
  requestHeaders: Record<string, unknown> | null;
  requestBody: Record<string, unknown> | null;
  lastResponse: Record<string, unknown> | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  nextRunAt: string | null;
}

// 任务执行结果
interface ProcessResult {
  success: boolean;
  processed: number;
  results: Array<ProcessResultItem>;
}

// 单个任务执行结果
interface ProcessResultItem {
  taskId: number;
  taskType: string;
  success: boolean;
  resultCount: number;
  error?: string;
}

function AdminPageContent() {
	const [isChecking, setIsChecking] = useState(true);
	const [isAuthenticated, setIsAuthenticated] = useState(false);
	const [password, setPassword] = useState('');
	const [authError, setAuthError] = useState('');
	const [accounts, setAccounts] = useState<Account[]>([]);
	const [loading, setLoading] = useState(false);
	
	// URL 状态同步
	const searchParams = useSearchParams();
	const router = useRouter();
	const pathname = usePathname();

	// Tab状态 - 从 URL 读取初始值
	const getInitialTab = useCallback((): TabType => {
		const tabParam = searchParams.get('tab');
		const validTabs: TabType[] = ['accounts', 'logs', 'stats', 'cron', 'tasks', 'ai-config'];
		if (tabParam && validTabs.includes(tabParam as TabType)) {
			return tabParam as TabType;
		}
		return 'accounts';
	}, [searchParams]);

	const [activeTab, setActiveTabState] = useState<TabType>(getInitialTab);

	// 切换 Tab 时同步 URL
	const setActiveTab = useCallback((tab: TabType) => {
		setActiveTabState(tab);
		const params = new URLSearchParams(searchParams.toString());
		params.set('tab', tab);
		router.push(`${pathname}?${params.toString()}`, { scroll: false });
	}, [searchParams, router, pathname]);

	// 监听 URL 变化更新 Tab
	useEffect(() => {
		const tabFromUrl = getInitialTab();
		if (tabFromUrl !== activeTab) {
			setActiveTabState(tabFromUrl);
		}
	}, [searchParams, getInitialTab, activeTab]);
	
	// 请求日志状态
	const [logs, setLogs] = useState<RequestLog[]>([]);
	const [logsLoading, setLogsLoading] = useState(false);
	const [logsPagination, setLogsPagination] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 0 });
	const [logFilter, setLogFilter] = useState({ requestType: '', isSuccess: '' });
	const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
	
	// 统计状态
	const [stats, setStats] = useState<Stats | null>(null);
	const [statsLoading, setStatsLoading] = useState(false);
	
	// 定时任务状态
	const [cronLoading, setCronLoading] = useState(false);
	const [cronResult, setCronResult] = useState<CronResult | null>(null);
	const [cronHistory, setCronHistory] = useState<RequestLog[]>([]);
		
	// 任务队列状态
	const [tasks, setTasks] = useState<Task[]>([]);
	const [tasksLoading, setTasksLoading] = useState(false);
	const [tasksStats, setTasksStats] = useState({ pending: 0, processing: 0, completed: 0, failed: 0 });
	const [tasksPagination, setTasksPagination] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 0 });
	const [processLoading, setProcessLoading] = useState(false);
	const [processResult, setProcessResult] = useState<ProcessResult | null>(null);
	const [selectedTask, setSelectedTask] = useState<Task | null>(null);
	
	// 编辑/新增弹窗
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editingAccount, setEditingAccount] = useState<Account | null>(null);
	const [formData, setFormData] = useState({
		name: '',
		cookie: '',
		token: '',
		fingerprint: '',
		isDefault: false,
	});

	// AI 配置状态
	const [aiPrompt, setAiPrompt] = useState('');
	const [aiPromptLoading, setAiPromptLoading] = useState(false);
	const [aiPromptSaving, setAiPromptSaving] = useState(false);

	// 检查登录状态
	useEffect(() => {
		fetch('/api/admin/auth')
			.then(res => res.json())
			.then(data => {
				setIsAuthenticated(data.authenticated);
				setIsChecking(false);
			})
			.catch(() => setIsChecking(false));
	}, []);

	// 登录
	const handleLogin = async () => {
		setLoading(true);
		setAuthError('');
		
		const res = await fetch('/api/admin/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ password }),
		});
		
		const data = await res.json();
		if (data.success) {
			setIsAuthenticated(true);
		} else {
			setAuthError(data.error || '登录失败');
		}
		setLoading(false);
	};

	// 登出
	const handleLogout = async () => {
		await fetch('/api/admin/auth', { method: 'DELETE' });
		setIsAuthenticated(false);
	};

	// 加载账号列表
	const loadAccounts = async () => {
		setLoading(true);
		try {
			const res = await fetch('/api/admin/accounts');
			const data = await res.json();
			if (!res.ok || !data.success) {
				throw new Error(data.error || '加载账号列表失败');
			}
			const normalizedAccounts: Account[] = ((data.data || []) as AccountApiResponse[]).map((account) => ({
				id: account.id,
				name: account.name,
				token: account.token,
				fingerprint: account.fingerprint,
				isValid: Boolean(account.is_valid),
				isDefault: Boolean(account.is_default),
				lastUsedAt: account.last_used_at,
				createdAt: account.created_at,
				cookiePreview: account.cookiePreview,
			}));
			setAccounts(normalizedAccounts);
		} catch (error) {
			console.error('加载账号列表失败:', error);
			alert(error instanceof Error ? error.message : '加载账号列表失败');
		} finally {
			setLoading(false);
		}
	};

	// 加载请求日志
	const loadLogs = async (page: number = 1) => {
		setLogsLoading(true);
		const params = new URLSearchParams({
			page: page.toString(),
			pageSize: logsPagination.pageSize.toString(),
		});
		if (logFilter.requestType) params.set('requestType', logFilter.requestType);
		if (logFilter.isSuccess) params.set('isSuccess', logFilter.isSuccess);
		
		const res = await fetch(`/api/admin/request-logs?${params}`);
		const data = await res.json();
		if (data.success) {
			setLogs(data.data);
			setLogsPagination(data.pagination);
		}
		setLogsLoading(false);
	};

	// 加载统计数据
	const loadStats = async () => {
		setStatsLoading(true);
		const res = await fetch('/api/admin/request-logs/stats');
		const data = await res.json();
		if (data.success) {
			setStats(data.data);
		}
		setStatsLoading(false);
	};

	// 执行定时同步
	const runCronSync = async () => {
		setCronLoading(true);
		setCronResult(null);
		try {
			const res = await fetch('/api/cron/sync-random-account');
			const data = await res.json();
			setCronResult(data);
			// 重新加载历史记录
			loadCronHistory();
		} catch (error) {
			setCronResult({
				success: false,
				error: error instanceof Error ? error.message : '请求失败',
			});
		}
		setCronLoading(false);
	};

	// 加载定时任务历史（最近的文章请求日志）
	const loadCronHistory = async () => {
		const params = new URLSearchParams({
			page: '1',
			pageSize: '10',
			requestType: 'articles',
		});
		const res = await fetch(`/api/admin/request-logs?${params}`);
		const data = await res.json();
		if (data.success) {
			setCronHistory(data.data);
		}
	};

	// 加载任务队列
	const loadTasks = async (page = 1) => {
		setTasksLoading(true);
		try {
			const res = await fetch(`/api/tasks?page=${page}&pageSize=20`);
			const data = await res.json();
			if (data.success) {
				// 转换字段名：下划线 -> 驼峰
				const tasks = (data.data || []).map((t: Record<string, unknown>) => ({
					id: t.id as number,
					taskType: t.task_type as string,
					priority: t.priority as number,
					status: t.status as string,
					payload: t.payload as Record<string, unknown>,
					baseUrl: t.base_url as string | null,
					pageIndex: t.page_index as number,
					pageTotal: t.page_total as number | null,
					retryCount: t.retry_count as number,
					maxRetry: t.max_retry as number,
					lastError: t.last_error as string | null,
					resultCount: t.result_count as number,
					relatedId: t.related_id as string | null,
					createdAt: t.created_at as string,
					startedAt: t.started_at as string | null,
					completedAt: t.completed_at as string | null,
					nextRunAt: t.next_run_at as string | null,
				}));
				setTasks(tasks);
					setTasksPagination(data.pagination || { page: 1, pageSize: 20, total: 0, totalPages: 0 });
			}
		} catch (error) {
			console.error('加载任务失败:', error);
		}
		setTasksLoading(false);
	};

	// 执行任务
	const processTasks = async () => {
		setProcessLoading(true);
		setProcessResult(null);
		try {
			const res = await fetch('/api/tasks/process', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({}),
			});
			const data = await res.json();
			setProcessResult(data);
			// 重新加载任务列表
			loadTasks();
		} catch (error) {
			setProcessResult({
				success: false,
				processed: 0,
				results: [],
			});
		}
		setProcessLoading(false);
	};

	// 创建测试任务
	const createTestTask = async () => {
		try {
			const res = await fetch('/api/tasks/sync/dajiala', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ keyword: 'AI', totalPages: 2, delayBetweenPages: 10 }),
			});
			const data = await res.json();
			if (data.success) {
				loadTasks();
			}
		} catch (error) {
			console.error('创建任务失败:', error);
		}
	};

	// 加载 AI 配置
	const loadAiConfig = async () => {
		setAiPromptLoading(true);
		try {
			const res = await fetch('/api/admin/ai-config');
			const data = await res.json();
			if (data.success) {
				setAiPrompt(data.data.prompt);
			}
		} catch (error) {
			console.error('加载 AI 配置失败:', error);
		}
		setAiPromptLoading(false);
	};

	// 保存 AI 配置
	const saveAiConfig = async () => {
		setAiPromptSaving(true);
		try {
			const res = await fetch('/api/admin/ai-config', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ prompt: aiPrompt }),
			});
			const data = await res.json();
			if (data.success) {
				alert('保存成功！');
			} else {
				alert('保存失败: ' + data.error);
			}
		} catch (error) {
			console.error('保存 AI 配置失败:', error);
			alert('保存失败');
		}
		setAiPromptSaving(false);
	};

	// 登录后加载数据
	useEffect(() => {
		if (isAuthenticated) {
			loadAccounts();
		}
	}, [isAuthenticated]);

	// Tab切换时加载数据
	useEffect(() => {
		if (isAuthenticated) {
			if (activeTab === 'logs') {
				loadLogs(1);
			} else if (activeTab === 'stats') {
				loadStats();
			} else if (activeTab === 'cron') {
				loadCronHistory();
			} else if (activeTab === 'tasks') {
				loadTasks();
			} else if (activeTab === 'ai-config') {
				loadAiConfig();
			}
		}
	}, [activeTab, logFilter]);

	// 打开新增弹窗
	const openCreateDialog = () => {
		setEditingAccount(null);
		setFormData({ name: '', cookie: '', token: '', fingerprint: '', isDefault: false });
		setDialogOpen(true);
	};

	// 打开编辑弹窗
	const openEditDialog = (account: Account) => {
		setEditingAccount(account);
		setFormData({
			name: account.name,
			cookie: '', // 编辑时不显示完整cookie
			token: account.token,
			fingerprint: account.fingerprint || '',
			isDefault: account.isDefault,
		});
		setDialogOpen(true);
	};

	// 保存账号
	const handleSave = async () => {
		setLoading(true);

		try {
			let res: Response;
			if (editingAccount) {
				// 更新
				const updateData: Record<string, unknown> = {
					name: formData.name,
					token: formData.token,
					fingerprint: formData.fingerprint,
					isDefault: formData.isDefault,
				};
				if (formData.cookie) updateData.cookie = formData.cookie;

				res = await fetch('/api/admin/accounts', {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ id: editingAccount.id, ...updateData }),
				});
			} else {
				// 新增
				res = await fetch('/api/admin/accounts', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(formData),
				});
			}
			const data = await res.json();
			if (!res.ok || !data.success) {
				throw new Error(data.error || '保存失败');
			}

			setDialogOpen(false);
			await loadAccounts();
		} catch (error) {
			console.error('保存失败:', error);
			alert(error instanceof Error ? error.message : '保存失败');
		} finally {
			setLoading(false);
		}
	};

	// 删除账号
	const handleDelete = async (id: number) => {
		if (!confirm('确定删除此账号？')) return;

		await fetch(`/api/admin/accounts?id=${id}`, { method: 'DELETE' });
		loadAccounts();
	};

	// 设为默认
	const setAsDefault = async (id: number) => {
		await fetch('/api/admin/accounts', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id, isDefault: true }),
		});
		loadAccounts();
	};

	// 标记为有效
	const markAsValid = async (id: number) => {
		await fetch('/api/admin/accounts', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id, isValid: true }),
		});
		loadAccounts();
	};

	// 格式化时间
	const formatTime = (dateStr: string) => {
		return new Date(dateStr).toLocaleString('zh-CN');
	};

		// 检查登录状态中
		if (isChecking) {
			return (
				<div className="min-h-screen flex items-center justify-center bg-gray-50">
					<div className="flex items-center gap-2">
						<RefreshCw className="w-5 h-5 animate-spin text-muted-foreground" />
						<span className="text-muted-foreground">验证中...</span>
					</div>
				</div>
			);
		}


	// 未登录界面
	if (!isAuthenticated) {
		return (
			<div className="min-h-screen bg-gray-50">
				{/* 顶部导航栏 */}
				<header className="bg-white border-b sticky top-0 z-10">
					<div className="max-w-4xl mx-auto px-4 h-14 flex items-center">
						<Link href="/" className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1">
							<ArrowLeft className="w-4 h-4" />
							首页
						</Link>
					</div>
				</header>

				{/* 登录卡片 */}
				<div className="flex items-center justify-center py-12 px-4">
					<Card className="w-full max-w-md">
						<CardHeader className="text-center">
							<div className="mx-auto mb-4 w-12 h-12 bg-primary rounded-full flex items-center justify-center">
								<Shield className="w-6 h-6 text-primary-foreground" />
							</div>
							<CardTitle>后台管理</CardTitle>
							<p className="text-sm text-muted-foreground mt-2">
								仅限管理员登录，暂不开放注册
							</p>
						</CardHeader>
						<CardContent className="space-y-4">
							<Input
								type="password"
								placeholder="请输入管理密码"
								value={password}
								onChange={(e) => setPassword(e.target.value)}
								onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
							/>
							{authError && (
								<p className="text-sm text-destructive text-center">{authError}</p>
							)}
							<Button className="w-full" onClick={handleLogin} disabled={loading}>
								登录
							</Button>
						</CardContent>
					</Card>
				</div>
			</div>
		);
	}

	return (
		<div className="min-h-screen bg-gray-50">
			{/* 顶部导航 */}
			<header className="bg-white border-b">
				<div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
					<div className="flex items-center gap-3">
						<Link href="/" className="flex items-center gap-2 text-muted-foreground hover:text-foreground">
							<ArrowLeft className="w-4 h-4" />
							返回首页
						</Link>
						<span className="text-muted-foreground">|</span>
						<h1 className="text-lg font-semibold">后台管理</h1>
					</div>
					<Button variant="outline" size="sm" onClick={handleLogout}>
						退出登录
					</Button>
				</div>
			</header>

			{/* Tab导航 */}
			<div className="bg-white border-b">
				<div className="max-w-6xl mx-auto px-4">
					<div className="flex gap-1">
						<button
							onClick={() => setActiveTab('accounts')}
							className={`px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
								activeTab === 'accounts'
									? 'border-primary text-primary'
									: 'border-transparent text-muted-foreground hover:text-foreground'
							}`}
						>
							<Users className="w-4 h-4 inline-block mr-2" />
							账号管理
						</button>
						<button
							onClick={() => setActiveTab('logs')}
							className={`px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
								activeTab === 'logs'
									? 'border-primary text-primary'
									: 'border-transparent text-muted-foreground hover:text-foreground'
							}`}
						>
							<Activity className="w-4 h-4 inline-block mr-2" />
							请求日志
						</button>
						<button
							onClick={() => setActiveTab('stats')}
							className={`px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
								activeTab === 'stats'
									? 'border-primary text-primary'
									: 'border-transparent text-muted-foreground hover:text-foreground'
							}`}
						>
							<BarChart3 className="w-4 h-4 inline-block mr-2" />
							统计分析
						</button>
							<button
								onClick={() => setActiveTab('cron')}
								className={`px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
									activeTab === 'cron'
										? 'border-primary text-primary'
										: 'border-transparent text-muted-foreground hover:text-foreground'
								}`}
							>
								<Clock className="w-4 h-4 inline-block mr-2" />
								定时任务
							</button>
							<button
								onClick={() => setActiveTab('tasks')}
								className={`px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
									activeTab === 'tasks'
										? 'border-primary text-primary'
										: 'border-transparent text-muted-foreground hover:text-foreground'
								}`}
							>
								<ListTodo className="w-4 h-4 inline-block mr-2" />
								任务队列
							</button>
							<button
								onClick={() => setActiveTab('ai-config')}
								className={`px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
									activeTab === 'ai-config'
										? 'border-primary text-primary'
										: 'border-transparent text-muted-foreground hover:text-foreground'
								}`}
							>
								<Sparkles className="w-4 h-4 inline-block mr-2" />
								AI配置
							</button>
					</div>
				</div>
			</div>

			{/* 主内容 */}
			<main className="max-w-6xl mx-auto px-4 py-6">
				{/* 账号管理Tab */}
				{activeTab === 'accounts' && (
					<>
						{/* 操作栏 */}
						<div className="flex items-center justify-between mb-6">
							<p className="text-muted-foreground">
								共 {accounts.length} 个账号
							</p>
							<div className="flex gap-2">
								<Button variant="outline" size="sm" onClick={loadAccounts} disabled={loading}>
									<RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
									刷新
								</Button>
								<Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
									<DialogTrigger asChild>
										<Button size="sm" onClick={openCreateDialog}>
											<Plus className="w-4 h-4 mr-2" />
											添加账号
										</Button>
									</DialogTrigger>
									<DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-xl">
										<DialogHeader>
											<DialogTitle>{editingAccount ? '编辑账号' : '添加账号'}</DialogTitle>
										</DialogHeader>
										<div className="space-y-4 pt-4">
											<div>
												<label className="text-sm font-medium">账号名称</label>
												<Input
													value={formData.name}
													onChange={(e) => setFormData({ ...formData, name: e.target.value })}
													placeholder="如: 笔记卡片"
												/>
											</div>
											<div>
												<label className="text-sm font-medium">Cookie *</label>
												<Textarea
													value={formData.cookie}
													onChange={(e) => setFormData({ ...formData, cookie: e.target.value })}
													placeholder="从浏览器复制完整 Cookie"
													rows={3}
													className="max-h-72 min-h-32 resize-y break-all font-mono text-xs"
												/>
												{editingAccount && (
													<p className="text-xs text-muted-foreground mt-1">
														留空则不修改现有 Cookie
													</p>
												)}
											</div>
											<div>
												<label className="text-sm font-medium">Token *</label>
												<Input
													value={formData.token}
													onChange={(e) => setFormData({ ...formData, token: e.target.value })}
													placeholder="如: 1617825703"
												/>
											</div>
											<div>
												<label className="text-sm font-medium">Fingerprint</label>
												<Input
													value={formData.fingerprint}
													onChange={(e) => setFormData({ ...formData, fingerprint: e.target.value })}
													placeholder="可选"
												/>
											</div>
											<div className="flex items-center gap-2">
												<Switch
													checked={formData.isDefault}
													onCheckedChange={(checked) => setFormData({ ...formData, isDefault: checked })}
												/>
												<label className="text-sm">设为默认账号</label>
											</div>
											<div className="flex justify-end gap-2 pt-4">
												<Button variant="outline" onClick={() => setDialogOpen(false)}>
													取消
												</Button>
												<Button
													onClick={handleSave}
													disabled={loading || !formData.token || (!editingAccount && !formData.cookie)}
												>
													保存
												</Button>
											</div>
										</div>
									</DialogContent>
								</Dialog>
							</div>
						</div>

						{/* 账号列表 */}
						<div className="space-y-3">
							{accounts.map((account) => (
								<Card key={account.id} className={account.isValid ? '' : 'border-destructive'}>
									<CardContent className="py-4">
										<div className="flex items-start justify-between">
											<div className="space-y-2">
												<div className="flex items-center gap-2">
													<span className="font-medium text-lg">{account.name}</span>
													{account.isDefault && (
														<Badge variant="default">默认</Badge>
													)}
													{account.isValid ? (
														<Badge variant="outline" className="text-green-600 border-green-600">
															<Check className="w-3 h-3 mr-1" />
															有效
														</Badge>
													) : (
														<Badge variant="destructive">
															<X className="w-3 h-3 mr-1" />
															已失效
														</Badge>
													)}
												</div>
												<div className="text-sm text-muted-foreground space-y-1">
													<p>Token: {account.token}</p>
													{account.fingerprint && (
														<p>Fingerprint: {account.fingerprint}</p>
													)}
													<p className="text-xs font-mono bg-gray-100 p-1 rounded">
														Cookie: {account.cookiePreview}
													</p>
													{account.lastUsedAt && (
														<p>最后使用: {new Date(account.lastUsedAt).toLocaleString()}</p>
													)}
												</div>
											</div>
											<div className="flex gap-2">
												{!account.isDefault && (
													<Button variant="outline" size="sm" onClick={() => setAsDefault(account.id)}>
														设为默认
													</Button>
												)}
												{!account.isValid && (
													<Button variant="outline" size="sm" onClick={() => markAsValid(account.id)}>
														标记有效
													</Button>
												)}
												<Button variant="outline" size="sm" onClick={() => openEditDialog(account)}>
													<Edit className="w-4 h-4" />
												</Button>
												<Button variant="outline" size="sm" onClick={() => handleDelete(account.id)}>
													<Trash2 className="w-4 h-4 text-destructive" />
												</Button>
											</div>
										</div>
									</CardContent>
								</Card>
							))}
						</div>

						{accounts.length === 0 && !loading && (
							<div className="text-center py-12 text-muted-foreground">
								<p>暂无账号</p>
								<p className="text-sm mt-2">点击上方"添加账号"创建第一个账号</p>
							</div>
						)}
					</>
				)}

				{/* 请求日志Tab */}
				{activeTab === 'logs' && (
					<>
						{/* 过滤器 */}
						<div className="flex items-center gap-4 mb-6">
							<div className="flex items-center gap-2">
								<label className="text-sm">类型:</label>
								<select
									value={logFilter.requestType}
									onChange={(e) => setLogFilter({ ...logFilter, requestType: e.target.value })}
									className="border rounded px-2 py-1 text-sm"
								>
									<option value="">全部</option>
									<option value="search">搜索</option>
									<option value="articles">文章</option>
								</select>
							</div>
							<div className="flex items-center gap-2">
								<label className="text-sm">状态:</label>
								<select
									value={logFilter.isSuccess}
									onChange={(e) => setLogFilter({ ...logFilter, isSuccess: e.target.value })}
									className="border rounded px-2 py-1 text-sm"
								>
									<option value="">全部</option>
									<option value="true">成功</option>
									<option value="false">失败</option>
								</select>
							</div>
							<Button variant="outline" size="sm" onClick={() => loadLogs(logsPagination.page)}>
								<RefreshCw className={`w-4 h-4 mr-2 ${logsLoading ? 'animate-spin' : ''}`} />
								刷新
							</Button>
						</div>

						{/* 日志表格 */}
						<div className="bg-white rounded-lg border overflow-hidden">
							<div className="overflow-x-auto">
								<table className="w-full text-sm">
									<thead className="bg-gray-50 border-b">
										<tr>
											<th className="px-4 py-3 text-left font-medium">时间</th>
											<th className="px-4 py-3 text-left font-medium">类型</th>
											<th className="px-4 py-3 text-left font-medium">关键词/公众号</th>
											<th className="px-4 py-3 text-left font-medium">状态</th>
											<th className="px-4 py-3 text-left font-medium">微信返回</th>
											<th className="px-4 py-3 text-left font-medium">结果数</th>
											<th className="px-4 py-3 text-left font-medium">耗时</th>
											<th className="px-4 py-3 text-left font-medium">错误信息</th>
											<th className="px-4 py-3 text-left font-medium">操作</th>
											</tr>
										</thead>
									<tbody className="divide-y">
										{logsLoading ? (
											<tr>
												<td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
													加载中...
												</td>
											</tr>
										) : logs.length === 0 ? (
											<tr>
												<td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
													暂无日志
												</td>
											</tr>
										) : (
											logs.map((log) => (
												<Fragment key={log.id}>
													<tr className={log.isSuccess ? '' : 'bg-red-50'}>
														<td className="px-4 py-3 whitespace-nowrap text-xs">
															{formatTime(log.createdAt)}
														</td>
														<td className="px-4 py-3">
															<Badge variant={log.requestType === 'search' ? 'default' : 'secondary'} className="text-xs">
																{log.requestType === 'search' ? '搜索' : '文章'}
															</Badge>
														</td>
														<td className="px-4 py-3 max-w-[200px] text-xs">
															{log.requestType === 'search' ? (
																<span title={log.keyword || ''}>{log.keyword || '-'}</span>
															) : (
																<div className="flex flex-col">
																	<span className="font-medium truncate" title={log.accountName || ''}>
																		{log.accountName || '-'}
																	</span>
																	<span className="text-muted-foreground text-[10px] truncate" title={log.fakeid || ''}>
																		{log.fakeid}
																	</span>
																</div>
															)}
														</td>
														<td className="px-4 py-3">
															{log.isSuccess ? (
																<span className="text-green-600 text-xs">✓ 成功</span>
															) : (
																<span className="text-red-600 text-xs">✗ 失败</span>
															)}
														</td>
														<td className="px-4 py-3 text-xs">
															{log.wechatRetCode !== null ? (
																<span className={log.wechatRetCode === 0 ? 'text-green-600' : 'text-red-600'}>
																	{log.wechatRetCode}
																	{log.wechatErrMsg && (
																		<span className="text-xs text-muted-foreground ml-1">
																			({log.wechatErrMsg})
																		</span>
																	)}
																</span>
															) : '-'}
														</td>
														<td className="px-4 py-3 text-xs">
															{log.resultCount ?? '-'}
														</td>
														<td className="px-4 py-3 text-xs">
															{log.durationMs ? `${log.durationMs}ms` : '-'}
														</td>
														<td className="px-4 py-3 max-w-[150px] truncate text-xs text-red-600" title={log.errorMessage || ''}>
															{log.errorMessage || '-'}
														</td>
														<td className="px-4 py-3">
															<Button
																variant="ghost"
																size="sm"
																className="text-xs h-6 px-2"
																onClick={() => setExpandedLogId(expandedLogId === log.id ? null : log.id)}
															>
																{expandedLogId === log.id ? '收起' : '详情'}
															</Button>
														</td>
													</tr>
													{expandedLogId === log.id && (
														<tr className="bg-gray-50">
															<td colSpan={9} className="px-4 py-3">
																<div className="text-sm space-y-2">
																	<div className="grid grid-cols-2 gap-4">
																		<div>
																			<span className="text-muted-foreground">请求类型：</span>
																			<span className="ml-2">{log.requestType === 'search' ? '搜索公众号' : '获取文章列表'}</span>
																		</div>
																		<div>
																			<span className="text-muted-foreground">HTTP 状态：</span>
																			<span className="ml-2">{log.responseStatus || '-'}</span>
																		</div>
																	</div>
																	<div>
																		<span className="text-muted-foreground block mb-1">请求 URL：</span>
																		<div className="bg-white p-2 rounded text-xs font-mono break-all max-h-24 overflow-y-auto border">
																			{log.requestUrl || '-'}
																		</div>
																	</div>
																	<div>
																		<span className="text-muted-foreground block mb-1">请求参数：</span>
																		<div className="bg-white p-2 rounded text-xs font-mono break-all max-h-32 overflow-y-auto border">
																			{log.requestParams ? (
																				<pre>{JSON.stringify(JSON.parse(log.requestParams), null, 2)}</pre>
																			) : '-'}
																		</div>
																	</div>
																	{log.errorMessage && (
																		<div>
																			<span className="text-muted-foreground block mb-1">错误信息：</span>
																			<div className="bg-red-50 p-2 rounded text-xs text-red-600 break-all border border-red-200">
																				{log.errorMessage}
																			</div>
																		</div>
																	)}
																</div>
															</td>
														</tr>
													)}
												</Fragment>
											))
										)}
									</tbody>
								</table>
							</div>
						</div>

						{/* 分页 */}
						{logsPagination.totalPages > 1 && (
							<div className="flex items-center justify-center gap-4 mt-6">
								<Button
									variant="outline"
									size="sm"
									onClick={() => loadLogs(logsPagination.page - 1)}
									disabled={logsPagination.page === 1 || logsLoading}
								>
									上一页
								</Button>
								<span className="text-sm text-muted-foreground">
									第 {logsPagination.page} / {logsPagination.totalPages} 页 (共 {logsPagination.total} 条)
								</span>
								<Button
									variant="outline"
									size="sm"
									onClick={() => loadLogs(logsPagination.page + 1)}
									disabled={logsPagination.page === logsPagination.totalPages || logsLoading}
								>
									下一页
								</Button>
							</div>
						)}
					</>
				)}

				{/* 统计分析Tab */}
				{activeTab === 'stats' && (
					<>
						{statsLoading ? (
							<div className="text-center py-12 text-muted-foreground">
								加载中...
							</div>
						) : stats ? (
							<>
								{/* 概览卡片 */}
								<div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<TrendingUp className="w-4 h-4" />
												<span className="text-sm">总请求数</span>
											</div>
											<p className="text-2xl font-bold">{stats.summary.total}</p>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<Check className="w-4 h-4" />
												<span className="text-sm">成功率</span>
											</div>
											<p className="text-2xl font-bold text-green-600">{stats.summary.successRate}%</p>
											<p className="text-xs text-muted-foreground">
												{stats.summary.successCount}/{stats.summary.total}
											</p>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<AlertTriangle className="w-4 h-4" />
												<span className="text-sm">频率控制</span>
											</div>
											<p className="text-2xl font-bold text-amber-600">{stats.summary.freqControlCount}</p>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<Clock className="w-4 h-4" />
												<span className="text-sm">平均耗时</span>
											</div>
											<p className="text-2xl font-bold">{stats.summary.avgDuration}ms</p>
										</CardContent>
									</Card>
								</div>

								{/* 类型分布 */}
								<div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
									<Card>
										<CardHeader>
											<CardTitle className="text-base">请求类型分布</CardTitle>
										</CardHeader>
										<CardContent>
											<div className="flex items-center gap-8">
												<div>
													<p className="text-sm text-muted-foreground">搜索请求</p>
													<p className="text-2xl font-bold">{stats.summary.searchCount}</p>
												</div>
												<div>
													<p className="text-sm text-muted-foreground">文章请求</p>
													<p className="text-2xl font-bold">{stats.summary.articlesCount}</p>
												</div>
											</div>
										</CardContent>
									</Card>

									<Card>
										<CardHeader>
											<CardTitle className="text-base">错误类型统计</CardTitle>
										</CardHeader>
										<CardContent>
											{stats.errorStats.length === 0 ? (
												<p className="text-muted-foreground">无错误</p>
											) : (
												<div className="space-y-2">
													{stats.errorStats.map((err) => (
														<div key={err.code} className="flex items-center justify-between">
															<span className="text-sm">错误码 {err.code}</span>
															<Badge variant="destructive">{err.count} 次</Badge>
														</div>
													))}
												</div>
											)}
										</CardContent>
									</Card>
								</div>

								{/* 每日统计 */}
								<Card className="mb-6">
									<CardHeader>
										<CardTitle className="text-base">每日请求统计</CardTitle>
									</CardHeader>
									<CardContent>
										{stats.dailyStats.length === 0 ? (
											<p className="text-muted-foreground">暂无数据</p>
										) : (
											<div className="space-y-2">
												{stats.dailyStats.slice(-7).map((day) => (
													<div key={day.date} className="flex items-center gap-4">
														<span className="text-sm w-24">{day.date}</span>
														<div className="flex-1 bg-gray-100 rounded-full h-4 overflow-hidden">
															<div
																className="bg-green-500 h-full"
																style={{ width: `${day.total > 0 ? (day.success / day.total) * 100 : 0}%` }}
															/>
														</div>
														<span className="text-sm text-muted-foreground w-32 text-right">
															{day.success}/{day.total} 成功
														</span>
													</div>
												))}
											</div>
										)}
									</CardContent>
								</Card>

								{/* 小时分布 */}
								<Card>
									<CardHeader>
										<CardTitle className="text-base">今日请求时段分布</CardTitle>
									</CardHeader>
									<CardContent>
										<div className="flex items-end gap-1 h-24">
											{stats.hourlyDistribution.map((h) => {
												const maxCount = Math.max(...stats.hourlyDistribution.map(x => x.count), 1);
												const height = (h.count / maxCount) * 100;
												return (
													<div
														key={h.hour}
														className="flex-1 bg-blue-400 rounded-t"
														style={{ height: `${height}%`, minHeight: '2px' }}
														title={`${h.hour}:00 - ${h.count}次`}
													/>
												);
											})}
										</div>
										<div className="flex justify-between text-xs text-muted-foreground mt-1">
											<span>0时</span>
											<span>6时</span>
											<span>12时</span>
											<span>18时</span>
											<span>24时</span>
										</div>
									</CardContent>
								</Card>
							</>
						) : (
							<div className="text-center py-12 text-muted-foreground">
								加载统计数据失败
							</div>
						)}
					</>
				)}

				{/* 定时任务Tab */}
				{activeTab === 'cron' && (
					<>
						<div className="flex items-center justify-between mb-6">
							<div>
								<h2 className="text-lg font-semibold">定时同步任务</h2>
								<p className="text-sm text-muted-foreground mt-1">
									每小时自动同步一个随机公众号的文章列表，保持数据新鲜
								</p>
							</div>
							<Button onClick={runCronSync} disabled={cronLoading}>
								{cronLoading ? (
									<>
										<RefreshCw className="w-4 h-4 mr-2 animate-spin" />
										同步中...
									</>
								) : (
									<>
										<Play className="w-4 h-4 mr-2" />
										立即执行
									</>
								)}
							</Button>
						</div>

						{/* 配置说明 */}
						<Card className="mb-6 border-blue-200 bg-blue-50">
							<CardContent className="pt-4">
								<p className="text-sm text-blue-800">
									<strong>自动调度配置：</strong>使用外部调度服务（如 cron-job.org）每小时调用以下地址即可实现自动同步：
								</p>
								<code className="block mt-2 p-2 bg-white rounded text-xs text-blue-900 break-all">
									{typeof window !== 'undefined' ? window.location.origin : ''}/api/cron/sync-random-account
								</code>
							</CardContent>
						</Card>

						{/* 执行结果 */}
						{cronResult && (
							<Card className="mb-6">
								<CardHeader className="pb-2">
									<CardTitle className="text-base">
										{cronResult.success ? (
											<span className="text-green-600">✓ 执行成功</span>
										) : (
											<span className="text-red-600">✗ 执行失败</span>
										)}
									</CardTitle>
								</CardHeader>
								<CardContent>
									{cronResult.success && cronResult.data ? (
										<div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
											<div>
												<span className="text-muted-foreground">公众号：</span>
												<span className="ml-2 font-medium">{cronResult.data.officialAccountName}</span>
											</div>
											<div>
												<span className="text-muted-foreground">使用账号：</span>
												<span className="ml-2">{cronResult.data.accountName}</span>
											</div>
											<div>
												<span className="text-muted-foreground">发现文章：</span>
												<span className="ml-2">{cronResult.data.articlesFound} 篇</span>
											</div>
											<div>
												<span className="text-muted-foreground">新增文章：</span>
												<span className="ml-2 text-green-600">{cronResult.data.newArticles} 篇</span>
											</div>
										</div>
									) : (
										<p className="text-red-600">{cronResult.error}</p>
									)}
								</CardContent>
							</Card>
						)}

						{/* 最近同步记录 */}
						<Card>
							<CardHeader>
								<CardTitle className="text-base">最近同步记录</CardTitle>
							</CardHeader>
							<CardContent>
								{cronHistory.length === 0 ? (
									<div className="text-center py-8 text-muted-foreground">
										暂无同步记录
									</div>
								) : (
									<div className="space-y-3">
										{cronHistory.map((log) => (
											<div key={log.id} className="flex items-center justify-between py-2 border-b last:border-0">
												<div className="flex items-center gap-3">
													{log.isSuccess ? (
														<span className="text-green-600">✓</span>
													) : (
														<span className="text-red-600">✗</span>
													)}
													<div>
														<p className="font-medium text-sm">{log.accountName || log.fakeid}</p>
														<p className="text-xs text-muted-foreground">
															{formatTime(log.createdAt)}
														</p>
													</div>
												</div>
												<div className="text-right text-sm">
													<p>{log.resultCount ?? 0} 篇文章</p>
													<p className="text-xs text-muted-foreground">{log.durationMs}ms</p>
												</div>
											</div>
										))}
									</div>
								)}
							</CardContent>
						</Card>
							{/* 分页 */}
							{tasksPagination.totalPages > 1 && (
								<div className="flex items-center justify-between mt-4">
									<div className="text-sm text-muted-foreground">
										共 {tasksPagination.total} 条任务，第 {tasksPagination.page} / {tasksPagination.totalPages} 页
									</div>
									<div className="flex gap-2">
										<Button variant="outline" size="sm" onClick={() => loadTasks(1)} disabled={tasksLoading || tasksPagination.page === 1}>首页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.page - 1)} disabled={tasksLoading || tasksPagination.page === 1}>上一页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.page + 1)} disabled={tasksLoading || tasksPagination.page === tasksPagination.totalPages}>下一页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.totalPages)} disabled={tasksLoading || tasksPagination.page === tasksPagination.totalPages}>末页</Button>
									</div>
								</div>
							)}
					</>
				)}

				{/* 任务队列Tab */}
				{activeTab === 'tasks' && (
					<>
						{/* 统计卡片 */}
						<div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold">{tasksStats.pending}</div>
									<div className="text-sm text-muted-foreground">待处理</div>
								</CardContent>
							</Card>
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold text-blue-600">{tasksStats.processing}</div>
									<div className="text-sm text-muted-foreground">处理中</div>
								</CardContent>
							</Card>
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold text-green-600">{tasksStats.completed}</div>
									<div className="text-sm text-muted-foreground">已完成</div>
								</CardContent>
							</Card>
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold text-red-600">{tasksStats.failed}</div>
									<div className="text-sm text-muted-foreground">失败</div>
								</CardContent>
							</Card>
						</div>

						{/* 操作栏 */}
						<div className="flex items-center justify-between mb-6">
							<p className="text-muted-foreground">
								共 {tasks.length} 个任务
							</p>
							<div className="flex gap-2">
								<Button variant="outline" size="sm" onClick={() => loadTasks()} disabled={tasksLoading}>
									<RefreshCw className={`w-4 h-4 mr-2 ${tasksLoading ? 'animate-spin' : ''}`} />
									刷新
								</Button>
								<Button 
									size="sm" 
									onClick={async () => {
										try {
											const res = await fetch('/api/tasks/process', { method: 'POST' });
											const data = await res.json();
											if (data.success) {
												loadTasks();
											}
										} catch (e) {
											console.error('执行失败', e);
										}
									}}
								>
									<Play className="w-4 h-4 mr-2" />
									执行下一个任务
								</Button>
							</div>
						</div>

						{/* 任务列表和详情 */}
							<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
								{/* 左侧：任务列表 */}
								<Card className="lg:max-h-[600px] lg:overflow-auto">
									<CardHeader className="pb-2 sticky top-0 bg-white z-10">
										<CardTitle className="text-base">任务列表</CardTitle>
									</CardHeader>
									<CardContent>
										{tasksLoading ? (
											<div className="text-center py-8 text-muted-foreground">
												<RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin" />
												加载中...
											</div>
										) : tasks.length === 0 ? (
											<div className="text-center py-8 text-muted-foreground">
												暂无任务
											</div>
										) : (
											<div className="space-y-2">
												{tasks.map((task) => (
													<div 
														key={task.id} 
														className={`flex items-center justify-between py-2 px-3 rounded cursor-pointer transition-colors ${
															selectedTask?.id === task.id 
																? 'bg-primary/10 border border-primary/30' 
																: 'hover:bg-muted/50'
														}`}
														onClick={() => setSelectedTask(task)}
													>
														<div className="flex items-center gap-3">
															<span className={`px-2 py-1 text-xs rounded ${
																task.status === 'completed' ? 'bg-green-100 text-green-800' :
																task.status === 'processing' ? 'bg-blue-100 text-blue-800' :
																task.status === 'failed' ? 'bg-red-100 text-red-800' :
																'bg-gray-100 text-gray-800'
															}`}>
																{task.status === 'completed' ? '已完成' :
																 task.status === 'processing' ? '处理中' :
																 task.status === 'failed' ? '失败' : '待处理'}
															</span>
															<div>
																<p className="font-medium text-sm">{task.taskType === 'dajiala_sync' ? '大家拉同步' : task.taskType === 'article_sync' ? '文章同步' : task.taskType === 'search_sync' ? '搜索同步' : task.taskType === 'dajiala_article' ? '文章数据同步' : task.taskType}</p>
																<p className="text-xs text-muted-foreground">
																	{String((task.payload as Record<string, unknown>)?.fakeid || (task.payload as Record<string, unknown>)?.keyword ||
																		(task.payload as Record<string, unknown>)?.kw || task.relatedId || '-')}
																</p>
															</div>
														</div>
														<div className="text-right text-sm">
															<p>{task.resultCount ?? '-'} 条</p>
														</div>
													</div>
												))}
											</div>
										)}
									</CardContent>
								</Card>

								{/* 右侧：任务详情 */}
								<Card className="lg:max-h-[600px] lg:overflow-auto">
									<CardHeader className="pb-2 sticky top-0 bg-white z-10">
										<CardTitle className="text-base">任务详情</CardTitle>
									</CardHeader>
									<CardContent>
										{selectedTask ? (
											<div className="space-y-4">
												{/* 基本信息 */}
												<div className="grid grid-cols-2 gap-3">
													<div>
														<p className="text-xs text-muted-foreground">任务ID</p>
														<p className="font-medium">{selectedTask.id}</p>
													</div>
													<div>
														<p className="text-xs text-muted-foreground">状态</p>
														<span className={`px-2 py-1 text-xs rounded ${
															selectedTask.status === 'completed' ? 'bg-green-100 text-green-800' :
															selectedTask.status === 'processing' ? 'bg-blue-100 text-blue-800' :
															selectedTask.status === 'failed' ? 'bg-red-100 text-red-800' :
															'bg-gray-100 text-gray-800'
														}`}>
															{selectedTask.status === 'completed' ? '已完成' :
															 selectedTask.status === 'processing' ? '处理中' :
															 selectedTask.status === 'failed' ? '失败' : '待处理'}
														</span>
													</div>
													<div>
														<p className="text-xs text-muted-foreground">任务类型</p>
														<p className="font-medium">{selectedTask.taskType === 'dajiala_sync' ? '大家拉同步' : selectedTask.taskType === 'article_sync' ? '文章同步' : selectedTask.taskType === 'search_sync' ? '搜索同步' : selectedTask.taskType === 'dajiala_article' ? '文章数据同步' : selectedTask.taskType}</p>
													</div>
													<div>
														<p className="text-xs text-muted-foreground">结果数量</p>
														<p className="font-medium">{selectedTask.resultCount ?? '-'} 条</p>
													</div>
													<div>
														<p className="text-xs text-muted-foreground">创建时间</p>
														<p className="font-medium text-sm">{new Date(selectedTask.createdAt).toLocaleString('zh-CN')}</p>
													</div>
													<div>
														<p className="text-xs text-muted-foreground">完成时间</p>
														<p className="font-medium text-sm">{selectedTask.completedAt ? new Date(selectedTask.completedAt).toLocaleString('zh-CN') : '-'}</p>
													</div>
												</div>

												{/* 关联信息 */}
												<div className="border-t pt-4">
													<p className="text-xs text-muted-foreground mb-2">关联信息</p>
													<div className="grid grid-cols-2 gap-2">
														<div>
															<p className="text-xs text-muted-foreground">关联ID</p>
															<p className="font-mono text-sm bg-muted p-2 rounded break-all">{selectedTask.relatedId || '-'}</p>
														</div>
														<div>
															<p className="text-xs text-muted-foreground">关联类型</p>
															<p className="font-mono text-sm bg-muted p-2 rounded break-all">{selectedTask.relatedType || '-'}</p>
														</div>
													</div>
												</div>

												{/* 请求信息 */}
												{(selectedTask.requestUrl || selectedTask.requestMethod) && (
													<div className="border-t pt-4">
														<p className="text-xs text-muted-foreground mb-2">请求信息</p>
														<div className="space-y-2">
															{selectedTask.requestUrl && (
																<div>
																	<p className="text-xs text-muted-foreground">请求URL</p>
																	<p className="font-mono text-xs bg-muted p-2 rounded break-all">{selectedTask.requestUrl}</p>
																</div>
															)}
															{selectedTask.requestMethod && (
																<div>
																	<p className="text-xs text-muted-foreground">请求方法</p>
																	<p className="font-mono text-sm bg-muted p-2 rounded">{selectedTask.requestMethod}</p>
																</div>
															)}
														</div>
													</div>
												)}

												{/* Payload */}
												<div className="border-t pt-4">
													<p className="text-xs text-muted-foreground mb-2">任务参数</p>
													<pre className="text-xs bg-muted p-3 rounded overflow-auto max-h-40">
														{JSON.stringify(selectedTask.payload, null, 2)}
													</pre>
												</div>

												{/* 请求体 */}
												{selectedTask.requestBody && (
													<div className="border-t pt-4">
														<p className="text-xs text-muted-foreground mb-2">请求体</p>
														<pre className="text-xs bg-muted p-3 rounded overflow-auto max-h-40">
															{JSON.stringify(selectedTask.requestBody, null, 2)}
														</pre>
													</div>
												)}

												{/* 响应结果 */}
												{selectedTask.lastResponse && (
													<div className="border-t pt-4">
														<p className="text-xs text-muted-foreground mb-2">响应结果</p>
														<pre className="text-xs bg-muted p-3 rounded overflow-auto max-h-40">
															{JSON.stringify(selectedTask.lastResponse, null, 2)}
														</pre>
													</div>
												)}

												{/* 错误信息 */}
												{selectedTask.lastError && (
													<div className="border-t pt-4">
														<p className="text-xs text-red-600 mb-2">错误信息</p>
														<pre className="text-xs bg-red-50 text-red-800 p-3 rounded overflow-auto max-h-40">
															{selectedTask.lastError}
														</pre>
													</div>
												)}
											</div>
										) : (
											<div className="text-center py-12 text-muted-foreground">
												点击左侧任务查看详情
											</div>
										)}
									</CardContent>
								</Card>
							</div>
							{/* 分页 */}
						{logsPagination.totalPages > 1 && (
							<div className="flex items-center justify-center gap-4 mt-6">
								<Button
									variant="outline"
									size="sm"
									onClick={() => loadLogs(logsPagination.page - 1)}
									disabled={logsPagination.page === 1 || logsLoading}
								>
									上一页
								</Button>
								<span className="text-sm text-muted-foreground">
									第 {logsPagination.page} / {logsPagination.totalPages} 页 (共 {logsPagination.total} 条)
								</span>
								<Button
									variant="outline"
									size="sm"
									onClick={() => loadLogs(logsPagination.page + 1)}
									disabled={logsPagination.page === logsPagination.totalPages || logsLoading}
								>
									下一页
								</Button>
							</div>
						)}
					</>
				)}

				{/* 统计分析Tab */}
				{activeTab === 'stats' && (
					<>
						{statsLoading ? (
							<div className="text-center py-12 text-muted-foreground">
								加载中...
							</div>
						) : stats ? (
							<>
								{/* 概览卡片 */}
								<div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<TrendingUp className="w-4 h-4" />
												<span className="text-sm">总请求数</span>
											</div>
											<p className="text-2xl font-bold">{stats.summary.total}</p>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<Check className="w-4 h-4" />
												<span className="text-sm">成功率</span>
											</div>
											<p className="text-2xl font-bold text-green-600">{stats.summary.successRate}%</p>
											<p className="text-xs text-muted-foreground">
												{stats.summary.successCount}/{stats.summary.total}
											</p>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<AlertTriangle className="w-4 h-4" />
												<span className="text-sm">频率控制</span>
											</div>
											<p className="text-2xl font-bold text-amber-600">{stats.summary.freqControlCount}</p>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="pt-4">
											<div className="flex items-center gap-2 text-muted-foreground mb-1">
												<Clock className="w-4 h-4" />
												<span className="text-sm">平均耗时</span>
											</div>
											<p className="text-2xl font-bold">{stats.summary.avgDuration}ms</p>
										</CardContent>
									</Card>
								</div>

								{/* 类型分布 */}
								<div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
									<Card>
										<CardHeader>
											<CardTitle className="text-base">请求类型分布</CardTitle>
										</CardHeader>
										<CardContent>
											<div className="flex items-center gap-8">
												<div>
													<p className="text-sm text-muted-foreground">搜索请求</p>
													<p className="text-2xl font-bold">{stats.summary.searchCount}</p>
												</div>
												<div>
													<p className="text-sm text-muted-foreground">文章请求</p>
													<p className="text-2xl font-bold">{stats.summary.articlesCount}</p>
												</div>
											</div>
										</CardContent>
									</Card>

									<Card>
										<CardHeader>
											<CardTitle className="text-base">错误类型统计</CardTitle>
										</CardHeader>
										<CardContent>
											{stats.errorStats.length === 0 ? (
												<p className="text-muted-foreground">无错误</p>
											) : (
												<div className="space-y-2">
													{stats.errorStats.map((err) => (
														<div key={err.code} className="flex items-center justify-between">
															<span className="text-sm">错误码 {err.code}</span>
															<Badge variant="destructive">{err.count} 次</Badge>
														</div>
													))}
												</div>
											)}
										</CardContent>
									</Card>
								</div>

								{/* 每日统计 */}
								<Card className="mb-6">
									<CardHeader>
										<CardTitle className="text-base">每日请求统计</CardTitle>
									</CardHeader>
									<CardContent>
										{stats.dailyStats.length === 0 ? (
											<p className="text-muted-foreground">暂无数据</p>
										) : (
											<div className="space-y-2">
												{stats.dailyStats.slice(-7).map((day) => (
													<div key={day.date} className="flex items-center gap-4">
														<span className="text-sm w-24">{day.date}</span>
														<div className="flex-1 bg-gray-100 rounded-full h-4 overflow-hidden">
															<div
																className="bg-green-500 h-full"
																style={{ width: `${day.total > 0 ? (day.success / day.total) * 100 : 0}%` }}
															/>
														</div>
														<span className="text-sm text-muted-foreground w-32 text-right">
															{day.success}/{day.total} 成功
														</span>
													</div>
												))}
											</div>
										)}
									</CardContent>
								</Card>

								{/* 小时分布 */}
								<Card>
									<CardHeader>
										<CardTitle className="text-base">今日请求时段分布</CardTitle>
									</CardHeader>
									<CardContent>
										<div className="flex items-end gap-1 h-24">
											{stats.hourlyDistribution.map((h) => {
												const maxCount = Math.max(...stats.hourlyDistribution.map(x => x.count), 1);
												const height = (h.count / maxCount) * 100;
												return (
													<div
														key={h.hour}
														className="flex-1 bg-blue-400 rounded-t"
														style={{ height: `${height}%`, minHeight: '2px' }}
														title={`${h.hour}:00 - ${h.count}次`}
													/>
												);
											})}
										</div>
										<div className="flex justify-between text-xs text-muted-foreground mt-1">
											<span>0时</span>
											<span>6时</span>
											<span>12时</span>
											<span>18时</span>
											<span>24时</span>
										</div>
									</CardContent>
								</Card>
							</>
						) : (
							<div className="text-center py-12 text-muted-foreground">
								加载统计数据失败
							</div>
						)}
					</>
				)}

				{/* 定时任务Tab */}
				{activeTab === 'cron' && (
					<>
						<div className="flex items-center justify-between mb-6">
							<div>
								<h2 className="text-lg font-semibold">定时同步任务</h2>
								<p className="text-sm text-muted-foreground mt-1">
									每小时自动同步一个随机公众号的文章列表，保持数据新鲜
								</p>
							</div>
							<Button onClick={runCronSync} disabled={cronLoading}>
								{cronLoading ? (
									<>
										<RefreshCw className="w-4 h-4 mr-2 animate-spin" />
										同步中...
									</>
								) : (
									<>
										<Play className="w-4 h-4 mr-2" />
										立即执行
									</>
								)}
							</Button>
						</div>

						{/* 配置说明 */}
						<Card className="mb-6 border-blue-200 bg-blue-50">
							<CardContent className="pt-4">
								<p className="text-sm text-blue-800">
									<strong>自动调度配置：</strong>使用外部调度服务（如 cron-job.org）每小时调用以下地址即可实现自动同步：
								</p>
								<code className="block mt-2 p-2 bg-white rounded text-xs text-blue-900 break-all">
									{typeof window !== 'undefined' ? window.location.origin : ''}/api/cron/sync-random-account
								</code>
							</CardContent>
						</Card>

						{/* 执行结果 */}
						{cronResult && (
							<Card className="mb-6">
								<CardHeader className="pb-2">
									<CardTitle className="text-base">
										{cronResult.success ? (
											<span className="text-green-600">✓ 执行成功</span>
										) : (
											<span className="text-red-600">✗ 执行失败</span>
										)}
									</CardTitle>
								</CardHeader>
								<CardContent>
									{cronResult.success && cronResult.data ? (
										<div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
											<div>
												<span className="text-muted-foreground">公众号：</span>
												<span className="ml-2 font-medium">{cronResult.data.officialAccountName}</span>
											</div>
											<div>
												<span className="text-muted-foreground">使用账号：</span>
												<span className="ml-2">{cronResult.data.accountName}</span>
											</div>
											<div>
												<span className="text-muted-foreground">发现文章：</span>
												<span className="ml-2">{cronResult.data.articlesFound} 篇</span>
											</div>
											<div>
												<span className="text-muted-foreground">新增文章：</span>
												<span className="ml-2 text-green-600">{cronResult.data.newArticles} 篇</span>
											</div>
										</div>
									) : (
										<p className="text-red-600">{cronResult.error}</p>
									)}
								</CardContent>
							</Card>
						)}

						{/* 最近同步记录 */}
						<Card>
							<CardHeader>
								<CardTitle className="text-base">最近同步记录</CardTitle>
							</CardHeader>
							<CardContent>
								{cronHistory.length === 0 ? (
									<div className="text-center py-8 text-muted-foreground">
										暂无同步记录
									</div>
								) : (
									<div className="space-y-3">
										{cronHistory.map((log) => (
											<div key={log.id} className="flex items-center justify-between py-2 border-b last:border-0">
												<div className="flex items-center gap-3">
													{log.isSuccess ? (
														<span className="text-green-600">✓</span>
													) : (
														<span className="text-red-600">✗</span>
													)}
													<div>
														<p className="font-medium text-sm">{log.accountName || log.fakeid}</p>
														<p className="text-xs text-muted-foreground">
															{formatTime(log.createdAt)}
														</p>
													</div>
												</div>
												<div className="text-right text-sm">
													<p>{log.resultCount ?? 0} 篇文章</p>
													<p className="text-xs text-muted-foreground">{log.durationMs}ms</p>
												</div>
											</div>
										))}
									</div>
								)}
							</CardContent>
						</Card>
							{/* 分页 */}
							{tasksPagination.totalPages > 1 && (
								<div className="flex items-center justify-between mt-4">
									<div className="text-sm text-muted-foreground">
										共 {tasksPagination.total} 条任务，第 {tasksPagination.page} / {tasksPagination.totalPages} 页
									</div>
									<div className="flex gap-2">
										<Button variant="outline" size="sm" onClick={() => loadTasks(1)} disabled={tasksLoading || tasksPagination.page === 1}>首页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.page - 1)} disabled={tasksLoading || tasksPagination.page === 1}>上一页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.page + 1)} disabled={tasksLoading || tasksPagination.page === tasksPagination.totalPages}>下一页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.totalPages)} disabled={tasksLoading || tasksPagination.page === tasksPagination.totalPages}>末页</Button>
									</div>
								</div>
							)}
					</>
				)}

				{/* 任务队列Tab */}
				{activeTab === 'tasks' && (
					<>
						{/* 统计卡片 */}
						<div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold">{tasksStats.pending}</div>
									<div className="text-sm text-muted-foreground">待处理</div>
								</CardContent>
							</Card>
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold text-blue-600">{tasksStats.processing}</div>
									<div className="text-sm text-muted-foreground">处理中</div>
								</CardContent>
							</Card>
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold text-green-600">{tasksStats.completed}</div>
									<div className="text-sm text-muted-foreground">已完成</div>
								</CardContent>
							</Card>
							<Card>
								<CardContent className="pt-4">
									<div className="text-2xl font-bold text-red-600">{tasksStats.failed}</div>
									<div className="text-sm text-muted-foreground">失败</div>
								</CardContent>
							</Card>
						</div>

						{/* 操作栏 */}
						<div className="flex items-center justify-between mb-6">
							<p className="text-muted-foreground">
								共 {tasks.length} 个任务
							</p>
							<div className="flex gap-2">
								<Button variant="outline" size="sm" onClick={() => loadTasks()} disabled={tasksLoading}>
									<RefreshCw className={`w-4 h-4 mr-2 ${tasksLoading ? 'animate-spin' : ''}`} />
									刷新
								</Button>
								<Button 
									size="sm" 
									onClick={async () => {
										try {
											const res = await fetch('/api/tasks/process', { method: 'POST' });
											const data = await res.json();
											if (data.success) {
												loadTasks();
											}
										} catch (e) {
											console.error('执行失败', e);
										}
									}}
								>
									<Play className="w-4 h-4 mr-2" />
									执行下一个任务
								</Button>
							</div>
						</div>

						{/* 任务列表 */}
						<Card>
							<CardHeader className="pb-2">
								<CardTitle className="text-base">任务列表</CardTitle>
							</CardHeader>
							<CardContent>
								{tasksLoading ? (
									<div className="text-center py-8 text-muted-foreground">
										<RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin" />
										加载中...
									</div>
								) : tasks.length === 0 ? (
									<div className="text-center py-8 text-muted-foreground">
										暂无任务
									</div>
								) : (
									<div className="space-y-3">
										{tasks.slice(0, 20).map((task) => (
											<div key={task.id} className="flex items-center justify-between py-2 border-b last:border-0">
												<div className="flex items-center gap-3">
													<span className={`px-2 py-1 text-xs rounded ${
														task.status === 'completed' ? 'bg-green-100 text-green-800' :
														task.status === 'processing' ? 'bg-blue-100 text-blue-800' :
														task.status === 'failed' ? 'bg-red-100 text-red-800' :
														'bg-gray-100 text-gray-800'
													}`}>
														{task.status === 'completed' ? '已完成' :
														 task.status === 'processing' ? '处理中' :
														 task.status === 'failed' ? '失败' : '待处理'}
													</span>
													<div>
														<p className="font-medium text-sm">{task.taskType === 'dajiala_sync' ? '大家拉同步' : task.taskType === 'article_sync' ? '文章同步' : task.taskType === 'search_sync' ? '搜索同步' : task.taskType === 'dajiala_article' ? '文章数据同步' : task.taskType}</p>
														<p className="text-xs text-muted-foreground">
															{String((task.payload as Record<string, unknown>)?.fakeid || (task.payload as Record<string, unknown>)?.keyword ||
																(task.payload as Record<string, unknown>)?.kw || task.relatedId || '-')}
														</p>
													</div>
												</div>
												<div className="text-right text-sm">
													<p>{task.resultCount ?? '-'} 条</p>
													<p className="text-xs text-muted-foreground">
														{new Date(task.createdAt).toLocaleString('zh-CN')}
													</p>
												</div>
											</div>
										))}
									</div>
								)}
							</CardContent>
						</Card>
							{/* 分页 */}
							{tasksPagination.totalPages > 1 && (
								<div className="flex items-center justify-between mt-4">
									<div className="text-sm text-muted-foreground">
										共 {tasksPagination.total} 条任务，第 {tasksPagination.page} / {tasksPagination.totalPages} 页
									</div>
									<div className="flex gap-2">
										<Button variant="outline" size="sm" onClick={() => loadTasks(1)} disabled={tasksLoading || tasksPagination.page === 1}>首页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.page - 1)} disabled={tasksLoading || tasksPagination.page === 1}>上一页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.page + 1)} disabled={tasksLoading || tasksPagination.page === tasksPagination.totalPages}>下一页</Button>
										<Button variant="outline" size="sm" onClick={() => loadTasks(tasksPagination.totalPages)} disabled={tasksLoading || tasksPagination.page === tasksPagination.totalPages}>末页</Button>
									</div>
								</div>
							)}
					</>
				)}

				{/* AI 配置 Tab */}
				{activeTab === 'ai-config' && (
					<Card>
						<CardHeader>
							<CardTitle>AI 文章生成提示词</CardTitle>
							<p className="text-sm text-muted-foreground">
								配置 AI 生成文章时使用的提示词模板。支持以下占位符：
							</p>
							<ul className="text-sm text-muted-foreground mt-2 space-y-1">
								<li><code className="bg-gray-100 px-1 rounded">{'{articleCount}'}</code> - 参考文章数量</li>
								<li><code className="bg-gray-100 px-1 rounded">{'{topicInstruction}'}</code> - 主题指令（如果有主题）</li>
								<li><code className="bg-gray-100 px-1 rounded">{'{articlesInfo}'}</code> - 参考文章信息</li>
							</ul>
						</CardHeader>
						<CardContent>
							{aiPromptLoading ? (
								<div className="flex items-center justify-center py-8">
									<RefreshCw className="w-5 h-5 animate-spin text-muted-foreground" />
									<span className="ml-2 text-muted-foreground">加载中...</span>
								</div>
							) : (
								<>
									<Textarea
										value={aiPrompt}
										onChange={(e) => setAiPrompt(e.target.value)}
										placeholder="请输入 AI 生成文章的提示词..."
										className="min-h-[400px] font-mono text-sm"
									/>
									<div className="mt-4 flex gap-2">
										<Button onClick={saveAiConfig} disabled={aiPromptSaving}>
											{aiPromptSaving ? (
												<>
													<RefreshCw className="w-4 h-4 animate-spin mr-2" />
													保存中...
												</>
											) : (
												<>
													<Check className="w-4 h-4 mr-2" />
													保存配置
												</>
											)}
										</Button>
										<Button variant="outline" onClick={loadAiConfig} disabled={aiPromptLoading}>
											<RefreshCw className="w-4 h-4 mr-2" />
											重置
										</Button>
									</div>
								</>
							)}
						</CardContent>
					</Card>
				)}

			</main>
		</div>
	);
}

// Loading fallback component
function AdminLoading() {
	return (
		<div className="min-h-screen flex items-center justify-center bg-gray-50">
			<div className="flex items-center gap-2">
				<RefreshCw className="w-5 h-5 animate-spin text-muted-foreground" />
				<span className="text-muted-foreground">加载中...</span>
			</div>
		</div>
	);
}

// Export with Suspense boundary for useSearchParams
export default function AdminPage() {
	return (
		<Suspense fallback={<AdminLoading />}>
			<AdminPageContent />
		</Suspense>
	);
}
