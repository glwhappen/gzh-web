'use client';

import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { AlertCircle, CheckCircle, Clock, Download, FileText, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { PageHeader } from '@/components/page-header';

interface OfficialAccount {
  fakeid: string;
  nickname: string;
  alias?: string;
}

interface Stats {
  total: number;
  withContent: number;
  withoutContent: number;
}

interface GeneratedArticle {
  appmsgid: string;
  title: string;
  digest?: string;
  create_time: string;
  source_articles?: Array<{
    title: string;
    link: string;
    author?: string;
  }>;
}

interface GenerationJob {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  message: string;
  result?: {
    title: string;
    appmsgid: string;
    sourceCount: number;
  };
  error?: string;
}

function stripPreviewText(value?: string | null): string {
  if (!value) return '';
  const text = value
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 140 ? `${text.slice(0, 140)}...` : text;
}

export default function AIInsightPage() {
  const [accounts, setAccounts] = useState<OfficialAccount[]>([]);
  const [accountSearchKeyword, setAccountSearchKeyword] = useState('');
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [showAccountSuggestions, setShowAccountSuggestions] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [stats, setStats] = useState<Stats>({ total: 0, withContent: 0, withoutContent: 0 });
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [topic, setTopic] = useState('');
  const [limit, setLimit] = useState(10);
  const [generatedArticles, setGeneratedArticles] = useState<GeneratedArticle[]>([]);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [generationJob, setGenerationJob] = useState<GenerationJob | null>(null);
  const accountSearchRef = useRef<HTMLInputElement>(null);
  const generationPollRef = useRef<NodeJS.Timeout | null>(null);

  const loadAuthStatus = async () => {
    try {
      const res = await fetch('/api/auth/me');
      const data = await res.json();
      setIsLoggedIn(Boolean(data.authenticated));
    } catch {
      setIsLoggedIn(false);
    }
  };

  const loadAccounts = async () => {
    try {
      const res = await fetch('/api/official-accounts?page=1&pageSize=1000');
      const data = await res.json();
      if (data.success) {
        setAccounts(data.data || []);
      }
    } catch (error) {
      console.error('加载公众号失败:', error);
    }
  };

  const loadStats = async () => {
    try {
      const params = buildSearchParams();
      const res = await fetch(`/api/ai-insight/articles/filter?${params}`);
      const data = await res.json();
      if (data.success) {
        setStats(data.stats);
      }
    } catch (error) {
      console.error('加载统计失败:', error);
    }
  };

  const loadGeneratedArticles = async () => {
    try {
      const res = await fetch('/api/ai-insight/generated-articles');
      const data = await res.json();
      if (data.success) {
        setGeneratedArticles(data.data || []);
      } else if (res.status === 401) {
        setGeneratedArticles([]);
      }
    } catch (error) {
      console.error('加载生成文章失败:', error);
    }
  };

  const buildSearchParams = () => {
    const params = new URLSearchParams();
    if (selectedAccounts.length > 0) {
      params.set('fakeid', selectedAccounts.join(','));
    }
    if (keyword) params.set('keyword', keyword);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    params.set('pageSize', '1');
    return params;
  };

  const handleSearch = async () => {
    setLoading(true);
    await loadStats();
    setLoading(false);
  };

  const handleFetchContent = async () => {
    setFetching(true);
    try {
      const res = await fetch('/api/ai-insight/articles/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fakeid: selectedAccounts.length > 0 ? selectedAccounts.join(',') : undefined,
          keyword,
          startDate,
          endDate,
          limit: 10,
        }),
      });
      
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        await loadStats();
      } else {
        alert('拉取失败: ' + data.error);
      }
    } catch (error) {
      console.error('拉取失败:', error);
      alert('拉取失败');
    }
    setFetching(false);
  };

  const handleGenerate = async () => {
    if (!isLoggedIn) {
      window.location.href = `/api/auth/login?next=${encodeURIComponent('/ai-insight')}`;
      return;
    }

    if (stats.withContent === 0) {
      alert('没有有内容的文章，无法生成');
      return;
    }

    setGenerating(true);
    try {
      const res = await fetch('/api/ai-insight/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fakeid: selectedAccounts.length > 0 ? selectedAccounts.join(',') : undefined,
          keyword,
          startDate,
          endDate,
          limit,
          topic,
          background: true,
        }),
      });
      
      const data = await res.json();
      if (data.success && data.data?.id) {
        setGenerationJob(data.data);
        startGenerationPolling(data.data.id);
      } else {
        setGenerationJob({
          id: 'request-failed',
          status: 'failed',
          message: '提交失败',
          error: data.error || '生成失败',
        });
      }
    } catch (error) {
      console.error('生成失败:', error);
      setGenerationJob({
        id: 'request-failed',
        status: 'failed',
        message: '提交失败',
        error: '网络错误，请稍后重试',
      });
    } finally {
      setGenerating(false);
    }
  };

  const startGenerationPolling = (jobId: string) => {
    if (generationPollRef.current) {
      clearInterval(generationPollRef.current);
    }

    generationPollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/ai-insight/generate?jobId=${encodeURIComponent(jobId)}`);
        const data = await res.json();
        if (!data.success) {
          throw new Error(data.error || '查询任务失败');
        }

        setGenerationJob(data.data);

        if (data.data.status === 'completed' || data.data.status === 'failed') {
          if (generationPollRef.current) {
            clearInterval(generationPollRef.current);
            generationPollRef.current = null;
          }
          if (data.data.status === 'completed') {
            await loadGeneratedArticles();
          }
        }
      } catch (error) {
        console.error('查询生成任务失败:', error);
        if (generationPollRef.current) {
          clearInterval(generationPollRef.current);
          generationPollRef.current = null;
        }
        setGenerationJob((current) => current ? {
          ...current,
          status: 'failed',
          message: '任务状态查询失败',
          error: error instanceof Error ? error.message : '查询失败',
        } : null);
      }
    }, 2000);
  };

  const filteredAccounts = accounts.filter(account => 
    account.nickname.toLowerCase().includes(accountSearchKeyword.toLowerCase()) ||
    (account.alias && account.alias.toLowerCase().includes(accountSearchKeyword.toLowerCase()))
  );

  const handleAddAccount = (fakeid: string) => {
    if (!selectedAccounts.includes(fakeid)) {
      setSelectedAccounts([...selectedAccounts, fakeid]);
    }
    setAccountSearchKeyword('');
    setShowAccountSuggestions(false);
  };

  const handleRemoveAccount = (fakeid: string) => {
    setSelectedAccounts(selectedAccounts.filter(id => id !== fakeid));
  };

  const getAccountName = (fakeid: string) => {
    const account = accounts.find(a => a.fakeid === fakeid);
    return account ? account.nickname : fakeid;
  };

  useEffect(() => {
    loadAuthStatus();
    loadAccounts();
    loadStats();
    loadGeneratedArticles();

    return () => {
      if (generationPollRef.current) {
        clearInterval(generationPollRef.current);
      }
    };
  }, []);

  const hasActiveGeneration = generationJob?.status === 'queued' || generationJob?.status === 'running';

  return (
    <div className="min-h-screen bg-gray-50 overflow-x-hidden">
      <PageHeader title="AI洞察 - 文章分析" homeLabel="首页" />
      
      <div className="max-w-4xl mx-auto px-3 sm:px-4 py-4 sm:py-6 space-y-5">
        <Card className="gap-0 py-0 overflow-visible">
          <CardHeader className="px-5 py-4 border-b bg-white/80">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Search className="w-5 h-5 text-blue-600" />
              筛选文章范围
            </CardTitle>
            <CardDescription>选定公众号、时间和关键词后，先看可用文章数量，再提交后台生成。</CardDescription>
          </CardHeader>
          <CardContent className="p-5">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="relative">
                <Label>公众号（留空=全部）</Label>
                <div className="space-y-2">
                  <Input
                    ref={accountSearchRef}
                    placeholder="输入关键词搜索公众号..."
                    value={accountSearchKeyword}
                    onChange={(e) => {
                      setAccountSearchKeyword(e.target.value);
                      setShowAccountSuggestions(true);
                    }}
                    onFocus={() => setShowAccountSuggestions(true)}
                  />
                  
                  {selectedAccounts.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {selectedAccounts.map(fakeid => (
                        <Badge key={fakeid} variant="secondary" className="flex items-center gap-1">
                          {getAccountName(fakeid)}
                          <X 
                            className="w-3 h-3 cursor-pointer" 
                            onClick={() => handleRemoveAccount(fakeid)}
                          />
                        </Badge>
                      ))}
                    </div>
                  )}
                  
                  {showAccountSuggestions && accountSearchKeyword && (
                    <div className="absolute z-20 w-full bg-white border rounded-md shadow-lg max-h-60 overflow-auto">
                      {filteredAccounts.length > 0 ? (
                        filteredAccounts.slice(0, 10).map(account => (
                          <div
                            key={account.fakeid}
                            className="px-3 py-2 hover:bg-gray-100 cursor-pointer"
                            onClick={() => handleAddAccount(account.fakeid)}
                          >
                            <div className="font-medium">{account.nickname}</div>
                            {account.alias && (
                              <div className="text-sm text-gray-500">{account.alias}</div>
                            )}
                          </div>
                        ))
                      ) : (
                        <div className="px-3 py-2 text-gray-500">未找到匹配的公众号</div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              
              <div>
                <Label htmlFor="ai-insight-keyword">关键词</Label>
                <Input
                  id="ai-insight-keyword"
                  placeholder="搜索标题或简介"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
              </div>
              
              <div>
                <Label htmlFor="ai-insight-start-date">开始日期</Label>
                <Input
                  id="ai-insight-start-date"
                  aria-label="开始日期"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
                {!startDate && <p className="mt-1 text-xs text-gray-500">未选择</p>}
              </div>
              
              <div>
                <Label htmlFor="ai-insight-end-date">结束日期</Label>
                <Input
                  id="ai-insight-end-date"
                  aria-label="结束日期"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
                {!endDate && <p className="mt-1 text-xs text-gray-500">未选择</p>}
              </div>
            </div>
            
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={handleSearch} disabled={loading} className="gap-2">
                {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                更新统计
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="px-5 py-4 border-b bg-white/80">
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="w-5 h-5 text-emerald-600" />
              文章可用性
            </CardTitle>
            <CardDescription>生成只会使用已经抓取到正文的文章。</CardDescription>
          </CardHeader>
          <CardContent className="p-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-lg border bg-gray-50 p-4">
                <div className="text-xs text-gray-500">匹配文章</div>
                <div className="mt-1 text-2xl font-semibold text-gray-900">{stats.total.toLocaleString()}</div>
              </div>
              <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-4">
                <div className="text-xs text-emerald-700">可用于生成</div>
                <div className="mt-1 text-2xl font-semibold text-emerald-700">{stats.withContent.toLocaleString()}</div>
              </div>
              <div className="rounded-lg border border-orange-100 bg-orange-50 p-4">
                <div className="text-xs text-orange-700">缺少正文</div>
                <div className="mt-1 text-2xl font-semibold text-orange-700">{stats.withoutContent.toLocaleString()}</div>
              </div>
            </div>
            
            <div className="mt-4 flex flex-wrap gap-2">
              <Button 
                onClick={handleFetchContent} 
                disabled={fetching || stats.withoutContent === 0}
                variant="outline"
                className="gap-2"
              >
                {fetching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                一键拉取无内容文章
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="px-5 py-4 border-b bg-white/80">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Sparkles className="w-5 h-5 text-purple-600" />
              后台生成 AI 文章
            </CardTitle>
            <CardDescription>点击后会立即提交后台任务，生成完成后自动出现在你的文章列表里。</CardDescription>
          </CardHeader>
          <CardContent className="p-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="ai-insight-topic">主题（可选）</Label>
                <Input
                  id="ai-insight-topic"
                  placeholder="例如：人工智能发展趋势"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="ai-insight-limit">参考文章数量</Label>
                <select
                  id="ai-insight-limit"
                  className="w-full px-3 py-2 border rounded-md"
                  value={limit}
                  onChange={(e) => setLimit(Number(e.target.value))}
                >
                  <option value="5">5篇</option>
                  <option value="10">10篇</option>
                  <option value="15">15篇</option>
                  <option value="20">20篇</option>
                </select>
              </div>
            </div>
            
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button 
                onClick={handleGenerate} 
                disabled={generating || hasActiveGeneration || stats.withContent === 0}
                className="bg-purple-600 hover:bg-purple-700 gap-2"
              >
                {generating || hasActiveGeneration ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {isLoggedIn ? (hasActiveGeneration ? '后台生成中' : '提交后台生成') : '登录后生成'}
              </Button>
              {stats.withContent === 0 && (
                <span className="text-sm text-gray-500">当前筛选范围没有可用正文，先拉取内容或调整筛选。</span>
              )}
            </div>

            {generationJob && (
              <div className={`mt-4 rounded-lg border p-4 ${
                generationJob.status === 'completed'
                  ? 'border-emerald-200 bg-emerald-50'
                  : generationJob.status === 'failed'
                    ? 'border-red-200 bg-red-50'
                    : 'border-purple-200 bg-purple-50'
              }`}>
                <div className="flex items-start gap-3">
                  {generationJob.status === 'completed' ? (
                    <CheckCircle className="w-5 h-5 text-emerald-600 mt-0.5" />
                  ) : generationJob.status === 'failed' ? (
                    <AlertCircle className="w-5 h-5 text-red-600 mt-0.5" />
                  ) : (
                    <Clock className="w-5 h-5 text-purple-600 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-gray-900">{generationJob.message}</div>
                    {generationJob.status === 'completed' && generationJob.result && (
                      <div className="mt-1 text-sm text-emerald-800">
                        已生成《{generationJob.result.title}》，基于 {generationJob.result.sourceCount} 篇文章。
                        <button
                          type="button"
                          className="ml-2 font-medium underline underline-offset-2"
                          onClick={() => window.open(`/articles/${generationJob.result?.appmsgid}`, '_blank')}
                        >
                          打开文章
                        </button>
                      </div>
                    )}
                    {generationJob.status === 'failed' && (
                      <div className="mt-1 text-sm text-red-700">{generationJob.error || '生成失败'}</div>
                    )}
                    {(generationJob.status === 'queued' || generationJob.status === 'running') && (
                      <div className="mt-1 text-sm text-purple-700">可以留在本页等待，也可以稍后回到“我的已生成文章”查看结果。</div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="px-5 py-4 border-b bg-white/80">
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="w-5 h-5 text-gray-700" />
              我的已生成文章 ({generatedArticles.length})
            </CardTitle>
            <CardDescription>只显示当前登录用户生成的 AI 洞察</CardDescription>
          </CardHeader>
          <CardContent className="p-5">
            {!isLoggedIn ? (
              <div className="rounded-lg border border-dashed bg-gray-50 p-6 text-sm text-gray-500">
                登录后可以查看和管理你生成过的 AI 洞察文章。
              </div>
            ) : generatedArticles.length > 0 ? (
              <div className="space-y-3">
                {generatedArticles.map((article) => (
                  <div 
                    key={article.appmsgid} 
                    className="border rounded-lg p-4 hover:bg-gray-50 cursor-pointer transition-colors"
                    onClick={() => window.open(`/articles/${article.appmsgid}`, '_blank')}
                  >
                    <div className="flex justify-between items-start gap-3">
                      <div className="flex-1">
                        <h3 className="font-semibold text-base sm:text-lg mb-2 line-clamp-2">{article.title}</h3>
                        {stripPreviewText(article.digest) && (
                          <p className="text-sm text-gray-600 mb-2 line-clamp-2">{stripPreviewText(article.digest)}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                          <span>
                            {new Date(article.create_time).toLocaleDateString('zh-CN', {
                              year: 'numeric',
                              month: 'long',
                              day: 'numeric',
                            })}
                          </span>
                          {article.source_articles && article.source_articles.length > 0 && (
                            <span>基于 {article.source_articles.length} 篇文章</span>
                          )}
                        </div>
                      </div>
                      <Badge variant="secondary" className="shrink-0">AI</Badge>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed bg-gray-50 p-6 text-sm text-gray-500">
                还没有生成记录。选择文章范围后生成一篇，它会保存到你的账号下。
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
