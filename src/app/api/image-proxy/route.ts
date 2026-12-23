import { NextRequest, NextResponse } from 'next/server';
import { fetchWechatPublicBody, parseWechatImageUrl } from '@/lib/wechat-public-fetch';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/apng']);

function matchesImageType(body: Uint8Array, contentType: string): boolean {
  const ascii = (start: number, end: number) => String.fromCharCode(...body.subarray(start, end));
  switch (contentType) {
    case 'image/jpeg': return body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
    case 'image/png':
    case 'image/apng': return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => body[index] === byte);
    case 'image/gif': return ['GIF87a', 'GIF89a'].includes(ascii(0, 6));
    case 'image/webp': return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'image/avif': return ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12));
    default: return false;
  }
}

export async function GET(request: NextRequest) {
  const value = new URL(request.url).searchParams.get('url');
  const url = value && parseWechatImageUrl(value);
  if (!url) return NextResponse.json({ error: '仅支持微信图片URL' }, { status: 400 });

  try {
    const { body, contentType } = await fetchWechatPublicBody(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://mp.weixin.qq.com/',
        Accept: [...IMAGE_TYPES].join(','),
      },
      timeoutMs: 12_000,
      maxBytes: 8 * 1024 * 1024,
      maxRedirects: 2,
      allowHttp: true,
      allowsRedirect: () => true,
      allowedTypes: IMAGE_TYPES,
    });
    if (!matchesImageType(body, contentType)) {
      return NextResponse.json({ error: '上游图片格式无效' }, { status: 502 });
    }
    return new NextResponse(body, {
      headers: {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (error) {
    const timedOut = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
    return NextResponse.json(
      { error: timedOut ? '上游图片请求超时' : '获取图片失败' },
      { status: timedOut ? 504 : 502 },
    );
  }
}
