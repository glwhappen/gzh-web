/**
 * 微信文章内容爬取相关工具函数
 */
import * as cheerio from 'cheerio';
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { fetchWechatPublicBody, parsePublicUrl, parseWechatImageUrl, PublicFetchError } from '@/lib/wechat-public-fetch';
import {
  getRandomProxy,
  fetchWithProxy as localFetchWithProxy,
  reportProxyFailure,
  reportProxySuccess,
  ProxyInfo as LocalProxyInfo,
} from '@/lib/local-proxy';

type ProxyFetchResponse = Awaited<ReturnType<typeof undiciFetch>>;
type FetchResponseLike = Awaited<ReturnType<typeof fetch>> | ProxyFetchResponse;

// 代理池配置
const PROXY_POOL_URL = process.env.PROXY_POOL_URL || 'https://proxy.coze.site';
const MAX_PROXY_RETRIES = 4; // 最多尝试4个代理
const USE_LOCAL_PROXY = !process.env.PROXY_POOL_URL || process.env.PROXY_POOL_URL === 'local'; // 默认使用本地代理
const ARTICLE_FETCH_TIMEOUT_MS = 15_000;

function getArticleFetchInit(): RequestInit {
  return {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(ARTICLE_FETCH_TIMEOUT_MS),
  };
}

/**
 * 代理信息（支持本地和在线代理池）
 */
interface ProxyInfo {
  ip: string;
  port: number;
  protocol: string;
  anonymity_level?: string;  // 在线代理池使用
  anonymity?: string;        // 本地代理使用
  response_time?: number;    // 在线代理池使用
  location?: string;         // 本地代理使用
  provider?: string;         // 本地代理使用
}

/**
 * 从代理池获取可用代理
 */
async function getAvailableProxy(): Promise<ProxyInfo | null> {
  // 使用本地代理文件
  if (USE_LOCAL_PROXY) {
    const proxy = getRandomProxy(true);
    if (proxy) {
      console.log(`[Local Proxy] 选择代理: ${proxy.ip}:${proxy.port}, 位置: ${proxy.location}, 匿名级别: ${proxy.anonymity}`);
    }
    return proxy;
  }
  
  // 使用在线代理池 API
  try {
    // 获取高匿、响应时间小于5000ms的HTTP代理，按响应时间升序
    const response = await fetch(
      `${PROXY_POOL_URL}/api/proxy/list?protocol=HTTP&anonymity_level=高匿&max_response_time=5000&sort_by=response_time&sort_order=asc&page_size=10`
    );
    
    if (!response.ok) {
      console.log('[Proxy Pool] 获取代理列表失败:', response.status);
      return null;
    }
    
    const data = await response.json();
    
    if (!data.success || !data.data || data.data.length === 0) {
      console.log('[Proxy Pool] 没有可用代理');
      return null;
    }
    
    // 随机选择一个代理（从响应时间最短的前几个中随机选）
    const candidates = data.data.slice(0, 5);
    const selected = candidates[Math.floor(Math.random() * candidates.length)];
    
    console.log(`[Proxy Pool] 选择代理: ${selected.ip}:${selected.port}, 协议: ${selected.protocol}, 响应时间: ${selected.response_time}ms`);
    
    return {
      ip: selected.ip,
      port: selected.port,
      protocol: selected.protocol,
      anonymity_level: selected.anonymity_level,
      response_time: selected.response_time
    };
  } catch (error) {
    console.error('[Proxy Pool] 获取代理失败:', error);
    return null;
  }
}

/**
 * 使用代理发送请求
 */
async function fetchWithProxy(url: string, proxy: ProxyInfo): Promise<ProxyFetchResponse> {
  // 本地代理使用 local-proxy 模块的函数
  if (USE_LOCAL_PROXY) {
    return localFetchWithProxy(url, proxy as LocalProxyInfo);
  }
  
  // 在线代理池
  const proxyUrl = `${proxy.protocol.toLowerCase()}://${proxy.ip}:${proxy.port}`;
  
  console.log(`[Proxy] 使用代理 ${proxyUrl} 请求 ${url}`);
  
  // 使用 undici 的 ProxyAgent
  const agent = new ProxyAgent(proxyUrl);
  
  const response = await undiciFetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate',
    },
    redirect: 'follow',
    dispatcher: agent,
  });
  
  return response;
}

/**
 * 文章元数据接口
 */
export interface ArticleMetadata {
  author: string | null;
  digest: string | null;
  cover: string | null;
  copyrightStat: number | null;
  sourceUrl: string | null;
}

// 自定义错误类：反爬机制
export class AntiCrawlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AntiCrawlError';
  }
}

// 自定义错误类：文章已失效
export class ArticleDeletedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArticleDeletedError';
  }
}

/**
 * 提取微信文章的 js_content 区域
 * 使用 cheerio 解析 HTML，更可靠
 */
export function extractJsContent(html: string): string | null {
  const $ = cheerio.load(html);
  const jsContent = $('#js_content');
  
  if (jsContent.length === 0) {
    return null;
  }
  
  // 返回 js_content 的内部 HTML
  return jsContent.html() || null;
}

/**
 * 处理图片链接，将微信图片转换为代理链接
 */
export function processImages(content: string): string {
  const $ = cheerio.load(content);
  
  // 处理所有图片
  $('img').each((_, el) => {
    const $img = $(el);
    const src = $img.attr('src');
    const dataSrc = $img.attr('data-src');
    
    // 优先处理 data-src（微信图片懒加载）
    const imgUrl = dataSrc || src;
    
    if (imgUrl && imgUrl.includes('qpic.cn')) {
      const proxyUrl = `/api/image-proxy?url=${encodeURIComponent(imgUrl)}`;
      $img.attr('src', proxyUrl);
      $img.attr('data-src', proxyUrl);
      // 移除懒加载相关属性，让图片直接显示
      $img.removeAttr('data-imgfileid');
    }
  });
  
  // 处理 CSS 中的背景图片 (background-image: url(...))
  // 微信文章中常使用 background-image 作为装饰图片
  $('[style]').each((_, el) => {
    const $el = $(el);
    const style = $el.attr('style');
    
    if (style && style.includes('background-image')) {
      // 匹配 background-image: url("...") 或 background-image: url(...)
      // 同时处理 &quot; 编码的引号
      let newStyle = style;
      
      // 处理 url("...") 和 url('...') 和 url(...) 格式
      // 同时处理 HTML 实体编码的引号 &quot;
      const urlPattern = /url\(\s*(['"]|&quot;)?([^)'"]+?)\1\s*\)/gi;
      
      newStyle = newStyle.replace(urlPattern, (match, quote, url) => {
        // 解码 HTML 实体
        const decodedUrl = url.replace(/&amp;/g, '&');
        
        if (decodedUrl.includes('qpic.cn') || decodedUrl.includes('mmbiz.qpic.cn')) {
          const proxyUrl = `/api/image-proxy?url=${encodeURIComponent(decodedUrl)}`;
          return `url("${proxyUrl}")`;
        }
        return match;
      });
      
      // 如果样式有变化，更新它
      if (newStyle !== style) {
        $el.attr('style', newStyle);
      }
    }
  });
  
  return $.html();
}

/**
 * 清理文章内容中的非正文元素
 * 使用 cheerio 精确操作 DOM，避免误删内容
 */
export function cleanArticleContent(content: string): string {
  const $ = cheerio.load(content);
  
  // 1. 移除公众号名片模块（只移除包含公众号关注卡片的元素）
  // 注意：mp_profile_iframe_wrp 可能只是外层容器，需要检查是否包含真正的名片元素
  $('mp-common-profile').each((_, el) => {
    // 找到包含这个名片的最小父元素
    const $parent = $(el).parent();
    if ($parent.hasClass('mp_profile_iframe_wrp') || $parent.hasClass('mp_profile_iframe')) {
      $parent.remove();
    } else {
      // 移除自身
      $(el).remove();
    }
  });
  
  // 移除其他公众号名片相关的自定义元素
  $('.mp_profile_iframe').not(':has(img)').remove();
  
  // 2. 移除 weui 对话框、弹窗、按钮等 UI 元素
  $('.weui-dialog').remove();
  $('.weui-toast').remove();
  $('.weui-btn').remove();
  
  // 3. 移除滑动提示
  $('.wx_stream_article_slide_tip').remove();
  
  // 4. 移除评论表情面板
  $('.comment_primary_emotion').remove();
  
  // 5. 移除网络提示和流式加载相关
  $('.wx_network_msg').remove();
  $('.wx_stream').remove();
  $('.wx_expand_article').remove();
  
  // 6. 移除"轻触阅读原文"文本（保留父元素）
  $('*').each((_, el) => {
    const $el = $(el);
    if ($el.children().length > 0) return;
    const text = $el.text();
    if (text.includes('轻触阅读原文')) {
      // 如果是纯文本节点，移除文本中的这个提示
      const newText = text.replace(/轻触阅读原文[^<]*/gi, '');
      $el.text(newText);
    }
  });
  
  // 7. 移除二维码区域
  $('.qr_code').remove();
  
  // 8. 移除底部提示区（只移除 div/section，不移除图片）
  $('div.rich_pages, section.rich_pages').remove();
  
  // 9. 移除 data-pm-slice 属性（编辑器元数据）
  $('[data-pm-slice]').removeAttr('data-pm-slice');
  
  // 10. 移除包含无用数据的 script 标签
  $('script').each((_, el) => {
    const $el = $(el);
    const content = $el.html() || '';
    if (content.includes('tagName') || content.includes('selector')) {
      $el.remove();
    }
  });
  
  // 11. 清理空标签（保守策略：只清理完全没有内容的）
  // 迭代多次，因为移除一个空标签可能导致外层也变空
  for (let i = 0; i < 5; i++) {
    let changed = false;
    $('div, section, span, p').each((_, el) => {
      const $el = $(el);
      if ($el.children().length === 0 && !$el.text().trim()) {
        $el.remove();
        changed = true;
      }
    });
    if (!changed) break;
  }
  
  return $.html();
}

/**
 * 检测是否遇到反爬机制或文章已失效
 */
function isAntiCrawlDetected(html: string): boolean {
  const antiCrawlKeywords = [
    '环境异常',
    '去验证',
    '访问频繁',
    '系统检测到异常',
    '请完成安全验证',
    'weui-msg__title',
    'weui-msg__desc',
    '操作频繁',
    '请稍后再试',
    '扫码登录',
    '未知错误，请稍后再试',
    '失效的验证页面',
    '你暂无权限查看此页面'
  ];
  
  return antiCrawlKeywords.some(keyword => html.includes(keyword));
}

/**
 * 检测是否是文章已失效
 */
function isArticleDeleted(html: string): boolean {
  const deletedKeywords = [
    '未知错误，请稍后再试',
    '失效的验证页面',
    '你暂无权限查看此页面',
    '该内容已被发布者删除',
    '该公众号已迁移'
  ];
  
  return deletedKeywords.some(keyword => html.includes(keyword));
}

/**
 * 解析文章类型
 * item_show_type: 0 - 普通文章
 * item_show_type: 8 - 分享图片
 * item_show_type: 9 - 分享视频（暂不支持）
 */
function parseArticleType(html: string): { itemShowType: number; appmsgType: number } {
  const itemShowTypeMatch = html.match(/item_show_type:\s*['"]?(\d+)['"]?/);
  const appmsgTypeMatch = html.match(/appmsg_type:\s*['"]?(\d+)['"]?/);
  
  return {
    itemShowType: itemShowTypeMatch ? parseInt(itemShowTypeMatch[1], 10) : 0,
    appmsgType: appmsgTypeMatch ? parseInt(appmsgTypeMatch[1], 10) : 0
  };
}

/**
 * 提取文章元数据（作者、摘要、封面、版权状态等）
 */
export function extractArticleMetadata(html: string): ArticleMetadata {
  const metadata: ArticleMetadata = {
    author: null,
    digest: null,
    cover: null,
    copyrightStat: null,
    sourceUrl: null
  };
  
  // 提取作者名 (多种格式)
  // 格式1: var author = "xxx"
  const authorMatch1 = html.match(/var author\s*=\s*['"]([^'"]+)['"]/);
  if (authorMatch1) {
    metadata.author = authorMatch1[1];
  }
  
  // 格式2: var nickname = "xxx" (公众号名称)
  if (!metadata.author) {
    const nicknameMatch = html.match(/var nickname\s*=\s*['"]([^'"]+)['"]/);
    if (nicknameMatch) {
      metadata.author = nicknameMatch[1];
    }
  }
  
  // 格式3: window.nickname = "xxx"
  if (!metadata.author) {
    const nicknameMatch2 = html.match(/window\.nickname\s*=\s*['"]([^'"]+)['"]/);
    if (nicknameMatch2) {
      metadata.author = nicknameMatch2[1];
    }
  }
  
  // 提取摘要 (多种格式)
  // 格式1: var msg_desc = "xxx"
  const descMatch = html.match(/var msg_desc\s*=\s*['"]([^'"]+)['"]/);
  if (descMatch) {
    metadata.digest = descMatch[1];
  }
  
  // 格式2: window.msg_desc = "xxx"
  if (!metadata.digest) {
    const descMatch2 = html.match(/window\.msg_desc\s*=\s*['"]([^'"]+)['"]/);
    if (descMatch2) {
      metadata.digest = descMatch2[1];
    }
  }
  
  // 格式3: meta og:description
  if (!metadata.digest) {
    const ogDescMatch = html.match(/<meta[^>]+property="og:description"[^>]+content="([^"]+)"/);
    if (ogDescMatch) {
      metadata.digest = ogDescMatch[1];
    }
  }
  
  // 提取封面 (多种格式)
  // 格式1: var msg_cdn_url = "xxx"
  const coverMatch = html.match(/var msg_cdn_url\s*=\s*['"]([^'"]+)['"]/);
  if (coverMatch) {
    metadata.cover = coverMatch[1];
  }
  
  // 格式2: window.msg_cdn_url = "xxx"
  if (!metadata.cover) {
    const coverMatch2 = html.match(/window\.msg_cdn_url\s*=\s*['"]([^'"]+)['"]/);
    if (coverMatch2) {
      metadata.cover = coverMatch2[1];
    }
  }
  
  // 格式3: meta og:image
  if (!metadata.cover) {
    const ogImageMatch = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/);
    if (ogImageMatch) {
      metadata.cover = ogImageMatch[1];
    }
  }
  
  // 提取版权状态 (多种格式)
  const copyrightMatch = html.match(/var copyright_stat\s*=\s*(\d+)/);
  if (copyrightMatch) {
    metadata.copyrightStat = parseInt(copyrightMatch[1], 10);
  }
  
  // 提取来源链接（转载文章）
  const sourceUrlMatch = html.match(/var source_url\s*=\s*['"]([^'"]+)['"]/);
  if (sourceUrlMatch) {
    metadata.sourceUrl = sourceUrlMatch[1];
  }
  
  // 如果上面没找到，尝试从 cgiDataNew 中提取
  if (!metadata.author) {
    const authorMatch2 = html.match(/"author"\s*:\s*"([^"]+)"/);
    if (authorMatch2) metadata.author = authorMatch2[1];
  }
  
  if (!metadata.digest) {
    const descMatch2 = html.match(/"desc"\s*:\s*"([^"]+)"/);
    if (descMatch2) metadata.digest = descMatch2[1];
  }
  
  if (!metadata.cover) {
    const coverMatch2 = html.match(/"cdn_url"\s*:\s*"([^"]+)"/);
    if (coverMatch2) metadata.cover = coverMatch2[1];
  }
  
  return metadata;
}

/**
 * 文章内容结果
 */
export interface ArticleContentResult {
  content: string | null;
  metadata: ArticleMetadata;
}

const WECHAT_ARTICLE_HOST = 'mp.weixin.qq.com';
const ARTICLE_HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const PUBLIC_ARTICLE_TAGS = new Set([
  'a', 'abbr', 'article', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup', 'dd', 'del',
  'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'i', 'img', 'li', 'mark', 'ol', 'p', 'pre', 'q', 'rp', 'rt', 'ruby', 's',
  'section', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'tr', 'u', 'ul', 'wbr',
]);
const PUBLIC_ARTICLE_STYLES = new Set([
  'background-color', 'background-position', 'background-repeat', 'background-size',
  'border', 'border-bottom', 'border-color', 'border-left', 'border-radius',
  'border-right', 'border-top', 'color', 'font-family', 'font-size', 'font-style', 'font-weight',
  'height', 'letter-spacing', 'line-height', 'margin', 'margin-bottom', 'margin-left', 'margin-right',
  'margin-top', 'max-width', 'padding', 'padding-bottom', 'padding-left', 'padding-right', 'padding-top',
  'text-align', 'text-decoration', 'text-indent', 'vertical-align', 'white-space', 'width', 'word-break',
]);

function isPublicArticleUrl(url: URL): boolean {
  return url.protocol === 'https:' && url.hostname === WECHAT_ARTICLE_HOST
    && !url.username && !url.password && !url.port
    && /^\/s(?:\/[A-Za-z0-9_-]+)?$/.test(url.pathname);
}

function publicArticleImageProxy(value: string): string | null {
  const url = parseWechatImageUrl(value.startsWith('//') ? `https:${value}` : value);
  return url ? `/api/image-proxy?url=${encodeURIComponent(url.href)}` : null;
}

function sanitizePublicArticle(content: string, articleUrl: URL): string | null {
  const $ = cheerio.load(content);
  $('script, style, iframe, object, embed, template, noscript, svg, math, form, textarea, select, title').remove();
  $('body *').each((_, element) => {
    const tag = element.tagName;
    const node = $(element);
    if (!PUBLIC_ARTICLE_TAGS.has(tag)) {
      node.replaceWith(node.contents());
      return;
    }

    const { alt, title, style, src, 'data-src': lazySrc, href, colspan, rowspan } = element.attribs;
    for (const attr of Object.keys(element.attribs)) node.removeAttr(attr);
    if (title) node.attr('title', title);
    if (style) {
      const safeStyles = style.split(';').flatMap(declaration => {
        const separator = declaration.indexOf(':');
        if (separator < 0) return [];
        const name = declaration.slice(0, separator).trim().toLowerCase();
        const value = declaration.slice(separator + 1).trim();
        if (name === 'background-image') {
          const image = /^url\(\s*(['"]?)([^)'"\\]+?)\1\s*\)$/i.exec(value);
          const proxy = image && publicArticleImageProxy(image[2]);
          return proxy ? [`background-image: url("${proxy}")`] : [];
        }
        return PUBLIC_ARTICLE_STYLES.has(name) && /^(?:[\w\s#.,%+\-'"/]+|rgba?\([\d\s.,%]+\))$/i.test(value)
          ? [`${name}: ${value}`] : [];
      });
      if (safeStyles.length) node.attr('style', safeStyles.join('; '));
    }
    if (tag === 'a' && href) {
      const target = parsePublicUrl(href, articleUrl);
      if (target && ['http:', 'https:'].includes(target.protocol) && !target.username && !target.password) {
        node.attr('href', target.href);
        node.attr('rel', 'noopener noreferrer');
      }
    }
    if (tag === 'img') {
      const imageUrl = [lazySrc, src].filter(Boolean).map(publicArticleImageProxy).find(Boolean);
      if (!imageUrl) {
        node.remove();
        return;
      }
      node.attr('src', imageUrl);
      node.attr('alt', alt ?? '');
    }
    if (tag === 'td' || tag === 'th') {
      if (/^[1-9]\d{0,2}$/.test(colspan)) node.attr('colspan', colspan);
      if (/^[1-9]\d{0,2}$/.test(rowspan)) node.attr('rowspan', rowspan);
    }
  });
  const body = $('body');
  return body.text().trim() || body.find('img').length ? body.html() : null;
}

export async function fetchPublicWechatArticle(link: string): Promise<ArticleContentResult> {
  const url = parsePublicUrl(link);
  if (!url || !isPublicArticleUrl(url)) throw new PublicFetchError('无效的微信文章链接');
  url.hash = '';
  const { body, finalUrl } = await fetchWechatPublicBody(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49',
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'zh-CN,zh;q=0.9',
    },
    timeoutMs: 58_000,
    maxBytes: 4 * 1024 * 1024,
    maxRedirects: 3,
    allowsRedirect: isPublicArticleUrl,
    allowedTypes: ARTICLE_HTML_TYPES,
  });
  const html = new TextDecoder().decode(body);
  const $ = cheerio.load(html);
  if ($('.weui-msg__title, .weui-msg__desc').length && !$('#js_content').length) {
    throw new AntiCrawlError('上游要求安全验证或不可访问');
  }
  const extracted = extractArticleBody(html, content => sanitizePublicArticle(content, finalUrl));
  if (!extracted.content) {
    if (isArticleDeleted(html)) throw new ArticleDeletedError('文章已失效或被删除');
    if (isAntiCrawlDetected(html)) throw new AntiCrawlError('上游要求安全验证或不可访问');
    throw new PublicFetchError('未找到可用正文');
  }
  return extracted;
}


/**
 * 获取文章内容（支持代理池）
 * @param link 文章链接
 * @param retryIndex 重试索引
 * @param forceProxy 是否强制使用代理（批量拉取时建议为 true）
 */
export async function fetchArticleContent(link: string, retryIndex: number = 0, forceProxy: boolean = false): Promise<ArticleContentResult> {
  console.log(`[Article Content] 开始爬取文章内容: ${link}, 第 ${retryIndex + 1} 次尝试, 强制代理: ${forceProxy}`);
  
  // 初始化默认的 metadata
  const metadata: ArticleMetadata = {
    author: null,
    digest: null,
    cover: null,
    copyrightStat: null,
    sourceUrl: null,
  };
  
  // 是否使用代理 - 默认不使用代理，直接本地请求
  const useProxy = false;
  const proxy: ProxyInfo | null = null;
  
  console.log('[Article Content] 使用本地直连，不走代理');
  
  try {
    let response: FetchResponseLike;
    
    if (useProxy && proxy) {
      // 使用代理请求
      try {
        response = await fetchWithProxy(link, proxy);
      } catch (proxyError) {
        if (USE_LOCAL_PROXY) {
          reportProxyFailure(proxy as LocalProxyInfo, proxyError);
        }
        console.log('[Article Content] 代理请求失败:', proxyError);
        
        // 如果还有重试次数，尝试下一个代理
        if (retryIndex < MAX_PROXY_RETRIES) {
          console.log(`[Article Content] 尝试使用下一个代理 (${retryIndex + 1}/${MAX_PROXY_RETRIES})`);
          await new Promise(resolve => setTimeout(resolve, 500));
          return fetchArticleContent(link, retryIndex + 1, forceProxy);
        }
        
        if (forceProxy) {
          throw new AntiCrawlError('所有代理都失败，已停止本轮强制代理抓取');
        }

        console.log('[Article Content] 所有代理都失败，尝试直连');
        response = await fetch(link, getArticleFetchInit());
      }
    } else {
      // 直连请求
      response = await fetch(link, getArticleFetchInit());
    }

    if (!response.ok) {
      if (useProxy && proxy && USE_LOCAL_PROXY) {
        reportProxyFailure(proxy as LocalProxyInfo, `HTTP ${response.status}`);
      }
      console.log(`[Article Content] HTTP 状态码: ${response.status}`);

      if (useProxy && retryIndex < MAX_PROXY_RETRIES) {
        console.log(`[Article Content] HTTP 失败，尝试下一个代理 (${retryIndex + 1}/${MAX_PROXY_RETRIES})`);
        await new Promise(resolve => setTimeout(resolve, 500));
        return fetchArticleContent(link, retryIndex + 1, forceProxy);
      }

      return { content: null, metadata };
    }

    if (useProxy && proxy && USE_LOCAL_PROXY) {
      reportProxySuccess(proxy as LocalProxyInfo);
    }

    const html = await response.text();
    console.log(`[Article Content] 获取到 HTML 长度: ${html.length}`);

    // 检测文章是否已失效
    if (isArticleDeleted(html)) {
      console.log('[Article Content] 文章已失效或被删除');
      throw new ArticleDeletedError('文章已失效或被删除');
    }

    // 检测反爬机制
    if (isAntiCrawlDetected(html)) {
      console.log('[Article Content] 检测到反爬机制');
      
      // 如果还有重试次数，使用代理重试
      if (retryIndex < MAX_PROXY_RETRIES) {
        console.log(`[Article Content] 尝试使用代理重试 (${retryIndex + 1}/${MAX_PROXY_RETRIES})`);
        // 延迟 1-2 秒后重试
        await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 1000));
        return fetchArticleContent(link, retryIndex + 1, forceProxy);
      }
      
      throw new AntiCrawlError('检测到反爬机制，已尝试多个代理仍失败');
    }

    const url = parsePublicUrl(link);
    return extractArticleBody(html, content => url?.hostname === WECHAT_ARTICLE_HOST
      ? sanitizePublicArticle(cleanArticleContent(content), url)
      : cleanArticleContent(processImages(content)));
  } catch (error) {
    if (error instanceof AntiCrawlError) {
      throw error;
    }
    console.error('[Article Content] 爬取失败:', error);
    return { content: null, metadata };
  }
}

function extractArticleBody(html: string, finish: (content: string) => string | null): ArticleContentResult {
  const { itemShowType, appmsgType } = parseArticleType(html);
  console.log(`[Article Content] 文章类型: itemShowType=${itemShowType}, appmsgType=${appmsgType}`);
  const metadata = extractArticleMetadata(html);

  const standardContent = extractJsContent(html);
  const finished = standardContent && finish(standardContent);
  if (finished) return { content: finished, metadata };

  const contentNoencode = html.match(/content_noencode:\s*JsDecode\(['"]([\s\S]*?)['"]\)/)?.[1];
  if (!contentNoencode) return { content: null, metadata };

  const text = contentNoencode
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r');
  const paragraphs = text.split(/\n+/).map(paragraph => paragraph.trim()).filter(Boolean);
  const images = Array.from(html.matchAll(/cdn_url:\s*JsDecode\(['"]([^'"]+)['"]\)/g), match => match[1])
    .filter(url => url.startsWith('http'));
  const content = paragraphs.map(paragraph => `<p>${paragraph}</p>`).join('') + images.map(url =>
    `<img src="${url}" alt="图片" style="max-width: 100%; height: auto; display: block; margin: 10px 0;" />`
  ).join('');
  return { content: content ? finish(content) || null : null, metadata };
}
