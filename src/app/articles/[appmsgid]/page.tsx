'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  ArrowLeft,
  ExternalLink,
  User,
  Loader2,
  AlertCircle,
  Clock,
  Copy,
  RefreshCw,
  Check,
  Edit3,
  Save,
} from 'lucide-react';
import { UserStatus } from '@/components/user-status';

// 缓存相关常量
const ARTICLE_CACHE_PREFIX = 'article_detail_';
const ARTICLE_CACHE_DURATION = 10 * 60 * 1000; // 10 分钟缓存有效期

interface ArticleCacheData {
	article: {
		id: number;
		appmsgid: string;
		fakeid: string;
		title: string;
		cover: string;
		link: string;
		digest: string;
		content: string | null;
		create_time: string;
		official_accounts?: {
			nickname: string;
			alias: string | null;
			round_head_img: string | null;
		};
	};
	timestamp: number;
}

// 获取文章缓存
function getArticleCache(appmsgid: string): ArticleCacheData | null {
	if (typeof window === 'undefined') return null;
	try {
		const key = ARTICLE_CACHE_PREFIX + appmsgid;
		const cached = localStorage.getItem(key);
		if (cached) {
			const data = JSON.parse(cached) as ArticleCacheData;
			if (Date.now() - data.timestamp < ARTICLE_CACHE_DURATION) {
				return data;
			}
		}
	} catch (e) {
		console.error('读取文章缓存失败:', e);
	}
	return null;
}

// 保存文章缓存
function setArticleCache(appmsgid: string, article: ArticleCacheData['article']) {
	if (typeof window === 'undefined') return;
	try {
		const key = ARTICLE_CACHE_PREFIX + appmsgid;
		const data: ArticleCacheData = {
			article,
			timestamp: Date.now(),
		};
		localStorage.setItem(key, JSON.stringify(data));
	} catch (e) {
		console.error('保存文章缓存失败:', e);
	}
}

interface Article {
  id: number;
  appmsgid: string;
  fakeid: string;
  title: string;
  cover: string;
  link: string;
  digest: string;
  content: string | null;
  create_time: string;
  author_name?: string;
  official_accounts?: {
    nickname: string;
    alias: string | null;
    round_head_img: string | null;
  };
  userEdit?: {
    hasEdit: boolean;
    updatedAt: string | null;
  };
  hasContent?: boolean;
  isFetching?: boolean;
  fetchFailed?: boolean;
  error?: string;
}

// 图片代理函数
function getProxyImageUrl(url: string | null | undefined): string | null {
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

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export default function ArticleDetailPage() {
  const params = useParams();
  const router = useRouter();
  const appmsgid = params.appmsgid as string;

  const [article, setArticle] = useState<Article | null>(null);
  const [contentStatus, setContentStatus] = useState<'loading' | 'fetching' | 'success' | 'failed' | 'timeout'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCopying, setIsCopying] = useState(false);
  const [isRefetching, setIsRefetching] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  // 返回上一页
  const handleBack = () => {
    // 优先使用浏览器返回，保留用户来源页面
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else if (article?.fakeid) {
      // 没有历史记录时，跳转到公众号页面
      router.push(`/gzh/${article.fakeid}`);
    } else {
      router.push('/articles');
    }
  };

  const [retryCount, setRetryCount] = useState(0);
  const MAX_RETRIES = 15; // 最多轮询 15 次（30秒）

  // 获取文章内容（触发后台爬取）
  const fetchContent = useCallback(async (currentRetry: number) => {
    try {
      const response = await fetch(`/api/articles/${appmsgid}?withContent=true`);
      const data = await response.json();

      if (data.error && !data.isFetching) {
        setErrorMessage(data.error);
        setContentStatus('failed');
        return;
      }

      setArticle(data.article);

      if (data.hasContent) {
        setContentStatus('success');
        // 保存到缓存
        setArticleCache(appmsgid, data.article);
      } else if (data.isFetching) {
        // 正在爬取，检查是否超时
        if (currentRetry >= MAX_RETRIES) {
          setContentStatus('timeout');
          setErrorMessage('内容获取超时，请稍后刷新重试');
        } else {
          setContentStatus('fetching');
          setRetryCount(currentRetry);
        }
      } else if (data.fetchFailed) {
        setContentStatus('failed');
        setErrorMessage(data.fetchError || data.error || '文章内容获取失败');
      }
    } catch (error) {
      console.error('获取内容失败:', error);
      setContentStatus('failed');
      setErrorMessage('获取内容时发生错误');
    }
  }, [appmsgid]);

  // 轮询内容状态
  useEffect(() => {
    if (contentStatus !== 'fetching') return;

    const timer = setTimeout(() => {
      fetchContent(retryCount + 1);
    }, 2000);

    return () => clearTimeout(timer);
  }, [contentStatus, retryCount, fetchContent]);

  // 获取文章基本信息
  useEffect(() => {
    const fetchArticleInfo = async () => {
      try {
        // 1. 获取基本信息
        const response = await fetch(`/api/articles/${appmsgid}`);
        const data = await response.json();

        if (data.error) {
          setErrorMessage(data.error);
          setContentStatus('failed');
          return;
        }

        setArticle(data.article);
        // 保存缓存
        setArticleCache(appmsgid, data.article);

        // 2. 根据内容状态决定下一步
        if (data.hasContent) {
          // 已有内容，直接请求内容
          fetchContent(0);
        } else if (data.fetchFailed) {
          // 爬取失败（冷却期内）
          setContentStatus('failed');
          setErrorMessage(data.fetchError || data.error || '文章内容获取失败');
        } else if (data.isFetching) {
          // 正在爬取
          setContentStatus('fetching');
          fetchContent(0);
        } else {
          // 没有内容，触发后台爬取
          setContentStatus('fetching');
          fetchContent(0);
        }
      } catch (error) {
        console.error('获取文章信息失败:', error);
        setErrorMessage('文章不存在或已删除');
        setContentStatus('failed');
      }
    };

    if (appmsgid) {
      // 1. 先尝试读取缓存
      const cached = getArticleCache(appmsgid);
      if (cached && cached.article.content) {
        // 先显示缓存，再请求 API 覆盖为当前用户自己的版本
        setArticle(cached.article);
        setContentStatus('success');
      }
      // 2. 请求最新数据；登录用户会拿到自己的文章编辑副本
      fetchArticleInfo();
    }
  }, [appmsgid, fetchContent]);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((response) => response.json())
      .then((data) => setIsLoggedIn(Boolean(data.authenticated)))
      .catch(() => setIsLoggedIn(false));
  }, []);

  // 阅读原文
  const handleReadOriginal = () => {
    if (article?.link) {
      window.open(article.link, '_blank');
    }
  };

  // 复制全文（同时复制 HTML 和纯文本格式）
  const handleCopyContent = async () => {
    if (!article?.content) return;
    
    setIsCopying(true);
    try {
      const htmlContent = article.content;
      // 提取纯文本（简单去除 HTML 标签）
      const textContent = htmlContent
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n\n')
        .replace(/<[^>]*>/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      
      // 同时写入 HTML 和纯文本格式
      const clipboardItem = new ClipboardItem({
        'text/html': new Blob([htmlContent], { type: 'text/html' }),
        'text/plain': new Blob([textContent], { type: 'text/plain' })
      });
      
      await navigator.clipboard.write([clipboardItem]);
      // 短暂显示成功状态
      setTimeout(() => setIsCopying(false), 1500);
    } catch (error) {
      console.error('复制失败:', error);
      setIsCopying(false);
    }
  };

  // 重新拉取
  const handleRefetch = async () => {
    if (!appmsgid) return;
    
    setIsRefetching(true);
    try {
      const response = await fetch(`/api/articles/${appmsgid}/refetch`, {
        method: 'POST',
      });
      const data = await response.json();
      
      if (data.success) {
        // 清除缓存
        localStorage.removeItem(ARTICLE_CACHE_PREFIX + appmsgid);
        // 开始重新获取
        setContentStatus('fetching');
        setRetryCount(0);
        fetchContent(0);
      } else {
        setErrorMessage(data.error || '重新拉取失败');
      }
    } catch (error) {
      console.error('重新拉取失败:', error);
      setErrorMessage('重新拉取时发生错误');
    } finally {
      setIsRefetching(false);
    }
  };

  // 开始编辑
  const handleStartEdit = () => {
    if (!isLoggedIn) {
      window.location.href = `/api/auth/login?next=${encodeURIComponent(`/articles/${appmsgid}`)}`;
      return;
    }
    setIsEditing(true);
  };

  // 保存编辑
  const handleSaveEdit = async () => {
    if (!appmsgid || !contentRef.current) return;
    
    setIsSaving(true);
    try {
      const newContent = contentRef.current.innerHTML;
      
      const response = await fetch(`/api/articles/${appmsgid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: newContent }),
      });
      const data = await response.json();
      
      if (data.success) {
        // 更新本地状态
        setArticle(prev => prev ? { ...prev, content: newContent } : prev);
        // 更新缓存
        if (article) {
          setArticleCache(appmsgid, { ...article, content: newContent });
        }
        setIsEditing(false);
        setArticle(prev => prev ? {
          ...prev,
          userEdit: { hasEdit: data.scope === 'user', updatedAt: data.updatedAt || new Date().toISOString() },
        } : prev);
      } else {
        alert('保存失败: ' + (data.error || '未知错误'));
      }
    } catch (error) {
      console.error('保存失败:', error);
      alert('保存时发生错误');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 overflow-x-hidden">
      {/* 顶部导航 - 固定定位 */}
      <div className="fixed top-0 left-0 right-0 z-50 bg-white border-b shadow-sm">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleBack}
            className="text-gray-600"
          >
            <ArrowLeft className="w-4 h-4 mr-1" />
            返回列表
          </Button>
          <UserStatus />
        </div>
      </div>

      {/* 内容区域 - 添加 pt-20 为固定导航栏留出空间 */}
      <div className="max-w-3xl mx-auto px-4 pb-20 pt-20">
        {article && (
          <>
            {/* 封面图 */}
            {article.cover && (
              <div className="relative w-full aspect-[2.35/1] rounded-lg overflow-hidden mb-6 bg-gray-100">
                <img
                  src={getProxyImageUrl(article.cover) || undefined}
                  alt={article.title}
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            {/* 标题 */}
            <h1 className="text-xl font-bold text-gray-900 mb-4 leading-relaxed">
              {article.title}
            </h1>

            {/* 元信息 */}
            <div className="flex items-center justify-between gap-4 text-sm text-gray-500 mb-4 pb-4 border-b">
              <div className="flex items-center gap-4 flex-wrap">
                {article.official_accounts && (
                  <a
                    href={`/gzh/${article.fakeid}`}
                    className="flex items-center gap-2 hover:opacity-80 transition-opacity cursor-pointer"
                  >
                    {article.official_accounts.round_head_img ? (
                      <img
                        src={getProxyImageUrl(article.official_accounts.round_head_img) || undefined}
                        alt={article.official_accounts.nickname}
                        className="w-5 h-5 rounded-full object-cover"
                      />
                    ) : (
                      <div className="w-5 h-5 rounded-full bg-gray-200 flex items-center justify-center">
                        <User className="w-3 h-3 text-gray-400" />
                      </div>
                    )}
                    <span className="font-medium text-gray-700">{article.official_accounts.nickname}</span>
                  </a>
                )}
                {article.author_name && (
                  <div className="flex items-center gap-1">
                    <span className="text-gray-400">·</span>
                    <span>{article.author_name}</span>
                  </div>
                )}
                  {article.create_time && (
                  <div className="flex items-center gap-1">
                    <span className="text-gray-400">·</span>
                    <span>{formatDate(article.create_time)}</span>
                  </div>
                )}
              </div>
              
              {/* 功能按钮 */}
              {contentStatus === 'success' && article.content && (
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleCopyContent}
                    className="h-7 px-2 text-gray-500 hover:text-gray-700"
                    title="复制全文"
                  >
                    {isCopying ? (
                      <Check className="w-4 h-4 text-green-500" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    <span className="ml-1 text-xs">{isCopying ? '已复制' : '复制'}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleRefetch}
                    disabled={isRefetching}
                    className="h-7 px-2 text-gray-500 hover:text-gray-700"
                    title="重新拉取"
                  >
                    <RefreshCw className={`w-4 h-4 ${isRefetching ? 'animate-spin' : ''}`} />
                    <span className="ml-1 text-xs">{isRefetching ? '拉取中' : '更新'}</span>
                  </Button>
                  {/* 编辑/保存按钮 */}
                  {isEditing ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleSaveEdit}
                      disabled={isSaving}
                      className="h-7 px-2 text-green-600 hover:text-green-700 hover:bg-green-50"
                      title="保存编辑"
                    >
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      <span className="ml-1 text-xs">{isSaving ? '保存中' : '保存'}</span>
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleStartEdit}
                      className="h-7 px-2 text-gray-500 hover:text-gray-700"
                      title="编辑内容"
                    >
                      <Edit3 className="w-4 h-4" />
                      <span className="ml-1 text-xs">编辑</span>
                    </Button>
                  )}
                  {article.userEdit?.hasEdit && (
                    <div className="flex items-center gap-1 text-emerald-600">
                      <span className="text-gray-400">·</span>
                      <span>显示你的个人修改版</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 摘要 */}
            {article.digest && (
              <div className="text-gray-600 text-sm mb-6 pb-4 border-b leading-relaxed">
                {article.digest}
              </div>
            )}

            {/* 内容区域 */}
            <div className="bg-white rounded-lg border">
              {contentStatus === 'loading' && (
                <div className="p-8 text-center text-gray-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
                  <p>正在加载...</p>
                </div>
              )}

              {contentStatus === 'fetching' && (
                <div className="p-8 text-center text-gray-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
                  <p>正在获取文章内容...</p>
                  <p className="text-xs mt-1 text-gray-400">后台正在爬取，请稍候</p>
                </div>
              )}

              {contentStatus === 'success' && article.content && (
                <div 
                  ref={contentRef}
                  className={`article-content p-6 max-w-none ${isEditing ? 'ring-2 ring-blue-200 bg-blue-50/30' : ''}`}
                  contentEditable={isEditing}
                  suppressContentEditableWarning
                  dangerouslySetInnerHTML={{ __html: article.content }}
                />
              )}

              {contentStatus === 'failed' && (
                <div className="p-8 text-center">
                  <AlertCircle className="w-12 h-12 text-orange-400 mx-auto mb-3" />
                  <p className="text-gray-600 mb-1">文章内容暂时无法获取</p>
                  <p className="text-sm text-gray-400 mb-4">
                    {errorMessage || '请点击下方按钮查看原文'}
                  </p>
                  <div className="flex items-center justify-center gap-3">
                    <Button 
                      onClick={handleRefetch} 
                      disabled={isRefetching}
                      variant="outline"
                      className="gap-2"
                    >
                      <RefreshCw className={`w-4 h-4 ${isRefetching ? 'animate-spin' : ''}`} />
                      {isRefetching ? '正在重试...' : '重新拉取'}
                    </Button>
                    <Button onClick={handleReadOriginal} className="gap-2">
                      <ExternalLink className="w-4 h-4" />
                      阅读原文
                    </Button>
                  </div>
                </div>
              )}

              {contentStatus === 'timeout' && (
                <div className="p-8 text-center">
                  <Clock className="w-12 h-12 text-yellow-400 mx-auto mb-3" />
                  <p className="text-gray-600 mb-1">内容获取超时</p>
                  <p className="text-sm text-gray-400 mb-4">
                    {errorMessage || '请稍后刷新重试，或直接查看原文'}
                  </p>
                  <div className="flex gap-2 justify-center">
                    <Button variant="outline" onClick={() => {
                      setContentStatus('fetching');
                      setRetryCount(0);
                      fetchContent(0);
                    }}>
                      重试
                    </Button>
                    <Button onClick={handleReadOriginal} className="gap-2">
                      <ExternalLink className="w-4 h-4" />
                      阅读原文
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* 错误状态 - 没有文章数据 */}
        {!article && contentStatus === 'failed' && (
          <div className="bg-white rounded-lg border p-8 text-center">
            <AlertCircle className="w-12 h-12 text-red-400 mx-auto mb-3" />
            <p className="text-gray-600 mb-4">{errorMessage || '文章不存在'}</p>
            <Button variant="outline" onClick={handleBack}>
              返回列表
            </Button>
          </div>
        )}
      </div>

      {/* 底部阅读原文按钮 */}
      {article && article.link && contentStatus !== 'failed' && (
        <div className="fixed bottom-0 left-0 right-0 bg-white border-t py-3 px-4 z-10">
          <Button
            onClick={handleReadOriginal}
            variant="outline"
            className="w-full gap-2 text-sm"
          >
            <ExternalLink className="w-4 h-4 flex-shrink-0" />
            <span className="truncate">阅读原文</span>
          </Button>
        </div>
      )}
    </div>
  );
}
