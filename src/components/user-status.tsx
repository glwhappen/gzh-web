'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { LogIn, LogOut, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface AuthUser {
  id: string;
  username: string | null;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

export function UserStatus() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me')
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled) {
          setUser(data.authenticated ? data.user : null);
        }
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const logout = async () => {
    await fetch('/api/auth/logout?next=/', { method: 'POST' });
    window.location.href = '/';
  };

  if (loading) {
    return <div className="h-9 w-24 rounded-md bg-gray-100 animate-pulse" />;
  }

  if (!user) {
    return (
      <Button asChild size="sm" className="gap-2">
        <Link href="/api/auth/login?next=/">
          <LogIn className="w-4 h-4" />
          登录 / 注册
        </Link>
      </Button>
    );
  }

  const name = user.displayName || user.username || user.email || '已登录';

  return (
    <div className="flex items-center gap-2">
      <Button asChild variant="ghost" size="sm" className="gap-2 max-w-[180px]">
        <Link href="/me">
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt="" className="w-5 h-5 rounded-full object-cover" />
          ) : (
            <UserRound className="w-4 h-4" />
          )}
          <span className="truncate">{name}</span>
        </Link>
      </Button>
      <Button variant="ghost" size="sm" onClick={logout} className="px-2" title="退出登录" aria-label="退出登录">
        <LogOut className="w-4 h-4" />
      </Button>
    </div>
  );
}
