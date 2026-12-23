import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * 去除 HTML 标签，返回纯文本
 * 先解码 HTML 实体（如 &lt; &gt; &amp;），再去除 HTML 标签
 */
export function stripHtmlTags(html: string): string {
  if (!html) return '';
  
  // 解码 HTML 实体
  let text = html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
  
  // 去除 HTML 标签
  text = text.replace(/<[^>]*>/g, '');
  
  // 清理多余空白
  text = text.replace(/\s+/g, ' ').trim();
  
  return text;
}
