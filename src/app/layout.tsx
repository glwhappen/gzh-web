import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: {
    default: '微信公众号文章管理',
    template: '%s | 微信公众号文章管理',
  },
  description: '搜索公众号、浏览文章、管理监听和生成 AI 洞察的内容工作台',
  metadataBase: new URL('https://gzh.hsfp.cn'),
  authors: [{ name: '海上飞棚' }],
  generator: 'Next.js',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/icon-192.png',
  },
  openGraph: {
    title: '微信公众号文章管理',
    description: '搜索公众号、浏览文章、管理监听和生成 AI 洞察的内容工作台',
    url: 'https://gzh.hsfp.cn',
    siteName: '微信公众号文章管理',
    locale: 'zh_CN',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: '微信公众号文章管理',
    description: '搜索公众号、浏览文章、管理监听和生成 AI 洞察的内容工作台',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className={`antialiased`}>
        {children}
      </body>
    </html>
  );
}
