'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Edit3, LogIn, Newspaper, Sparkles, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/page-header';

interface AuthUser {
  id: string;
  username: string | null;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

interface ArticleEdit {
  appmsgid: string;
  updatedAt: string;
  article: {
    appmsgid: string;
    fakeid: string;
    title: string | null;
    digest: string | null;
    createTime: string | null;
    officialAccount: {
      nickname: string;
      alias: string | null;
    } | null;
  } | null;
}

interface GeneratedArticle {
  appmsgid: string;
  title: string | null;
  digest: string | null;
  create_time: string | null;
  source_articles?: Array<{ title: string; link: string; author?: string }>;
}

function formatDate(value: string | null) {
  if (!value) return '';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function MePage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [edits, setEdits] = useState<ArticleEdit[]>([]);
  const [generatedArticles, setGeneratedArticles] = useState<GeneratedArticle[]>([]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const authResponse = await fetch('/api/auth/me');
        const auth = await authResponse.json();
        if (cancelled) return;

        if (!auth.authenticated) {
          setUser(null);
          return;
        }

        setUser(auth.user);
        const editsResponse = await fetch('/api/user/article-edits');
        const editData = await editsResponse.json();
        if (!cancelled && editData.success) {
          setEdits(editData.edits || []);
        }

        const generatedResponse = await fetch('/api/ai-insight/generated-articles');
        const generatedData = await generatedResponse.json();
        if (!cancelled && generatedData.success) {
          setGeneratedArticles(generatedData.data || []);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const name = user?.displayName || user?.username || user?.email || '我的账号';

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader title="我的空间" />

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-5">
        {loading && (
          <Card className="p-6">
            <div className="h-16 bg-gray-100 rounded animate-pulse" />
          </Card>
        )}

        {!loading && !user && (
          <Card className="p-8 text-center">
            <UserRound className="w-10 h-10 mx-auto text-gray-300 mb-3" />
            <h2 className="text-lg font-semibold text-gray-900">先登录，才会有你的个人空间</h2>
            <p className="text-sm text-gray-500 mt-2 mb-5">
              登录后，文章编辑会保存到你的账号下，不影响其他人看到的原始内容。
            </p>
            <Button asChild>
              <Link href="/api/auth/login?next=/me" className="gap-2">
                <LogIn className="w-4 h-4" />
                登录 / 注册
              </Link>
            </Button>
          </Card>
        )}

        {user && (
          <>
            <Card className="p-5">
              <div className="flex items-center gap-4">
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} alt="" className="w-14 h-14 rounded-full object-cover" />
                ) : (
                  <div className="w-14 h-14 rounded-full bg-emerald-50 flex items-center justify-center">
                    <UserRound className="w-7 h-7 text-emerald-600" />
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-gray-900 truncate">{name}</h2>
                  <p className="text-sm text-gray-500 truncate">{user.email || user.username || '海上飞棚统一账号'}</p>
                </div>
              </div>
            </Card>

            <section>
              <div className="flex items-center gap-2 mb-3">
                <Edit3 className="w-4 h-4 text-emerald-600" />
                <h2 className="font-semibold text-gray-900">我修改过的文章</h2>
              </div>

              {edits.length === 0 ? (
                <Card className="p-6 text-center text-sm text-gray-500">
                  还没有个人修改。打开任意文章，点“编辑”保存后会出现在这里。
                </Card>
              ) : (
                <div className="space-y-3">
                  {edits.map((edit) => (
                    <Link key={edit.appmsgid} href={`/articles/${edit.appmsgid}`} className="block">
                      <Card className="p-4 hover:border-emerald-200 hover:shadow-sm transition-all">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0">
                            <Newspaper className="w-5 h-5 text-gray-400" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h3 className="font-medium text-gray-900 line-clamp-2">
                              {edit.article?.title || edit.appmsgid}
                            </h3>
                            <p className="text-xs text-gray-500 mt-1">
                              {edit.article?.officialAccount?.nickname || '公众号'} · 修改于 {formatDate(edit.updatedAt)}
                            </p>
                          </div>
                        </div>
                      </Card>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-4 h-4 text-purple-600" />
                <h2 className="font-semibold text-gray-900">我生成过的 AI 洞察</h2>
              </div>

              {generatedArticles.length === 0 ? (
                <Card className="p-6 text-center text-sm text-gray-500">
                  还没有生成记录。去 AI 洞察页生成文章后会出现在这里。
                </Card>
              ) : (
                <div className="space-y-3">
                  {generatedArticles.map((article) => (
                    <Link key={article.appmsgid} href={`/articles/${article.appmsgid}`} className="block">
                      <Card className="p-4 hover:border-purple-200 hover:shadow-sm transition-all">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-lg bg-purple-50 flex items-center justify-center flex-shrink-0">
                            <Sparkles className="w-5 h-5 text-purple-500" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h3 className="font-medium text-gray-900 line-clamp-2">
                              {article.title || article.appmsgid}
                            </h3>
                            <p className="text-xs text-gray-500 mt-1">
                              {formatDate(article.create_time)} · 基于 {article.source_articles?.length || 0} 篇文章
                            </p>
                          </div>
                        </div>
                      </Card>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
