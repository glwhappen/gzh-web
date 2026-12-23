const WECHAT_IMAGE_HOSTS = new Set([
  'mmbiz.qpic.cn', 'wx.qlogo.cn', 'mmecoa.qpic.cn', 'mme.qpic.cn', 'mmbiz.qlogo.cn',
]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
export const WX_PUSH_APPMSGID_PATTERN = /^wx_[A-Za-z0-9_-]{43}$/;
export const ARTICLE_CONTENT_RETRY_AFTER_MS = 30 * 60_000;

export function isWxPushArticleId(articleId: string): boolean {
  return articleId.length === 46 && WX_PUSH_APPMSGID_PATTERN.test(articleId);
}

export function parsePublicUrl(value: string, base?: URL): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

export function parseWechatImageUrl(value: string): URL | null {
  const url = parsePublicUrl(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || !WECHAT_IMAGE_HOSTS.has(url.hostname)
    || url.username || url.password || url.port) return null;
  url.hash = '';
  return url;
}

export class PublicFetchError extends Error {}

export async function fetchWechatPublicBody(url: URL, options: {
  headers: HeadersInit;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  allowHttp?: boolean;
  allowsRedirect: (target: URL) => boolean;
  allowedTypes: ReadonlySet<string>;
}): Promise<{ body: Uint8Array<ArrayBuffer>; contentType: string; finalUrl: URL }> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  for (let redirects = 0; ; redirects++) {
    const response = await fetch(url, {
      headers: options.headers, redirect: 'manual', cache: 'no-store', signal,
    });
    const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
    const size = Number(response.headers.get('content-length'));

    if (REDIRECT_STATUSES.has(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      const target = location ? parsePublicUrl(location, url) : null;
      if (redirects >= options.maxRedirects || !target || (target.protocol !== 'https:'
        && !(options.allowHttp && url.protocol === 'http:' && target.protocol === 'http:'))
        || target.hostname !== url.hostname || target.username || target.password || target.port
        || !options.allowsRedirect(target)) {
        throw new PublicFetchError('上游重定向不受支持');
      }
      url = target;
      continue;
    }

    if (response.status !== 200 || !response.body || !options.allowedTypes.has(contentType) || size > options.maxBytes) {
      await response.body?.cancel();
      if (response.status !== 200) throw new PublicFetchError(`上游返回 HTTP ${response.status}`);
      if (size > options.maxBytes) throw new PublicFetchError('上游响应超过体积限制');
      throw new PublicFetchError('上游响应类型或正文无效');
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > options.maxBytes) {
          await reader.cancel();
          throw new PublicFetchError('上游响应超过体积限制');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (!total) throw new PublicFetchError('上游响应为空');
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { body, contentType, finalUrl: url };
  }
}
