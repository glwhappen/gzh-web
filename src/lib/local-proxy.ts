/**
 * 本地代理池管理
 * 从 proxy-list.txt 文件读取代理列表
 */
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as fs from 'fs';
import * as path from 'path';

type ProxyFetchResponse = Awaited<ReturnType<typeof undiciFetch>>;

// 代理信息接口
export interface ProxyInfo {
  ip: string;
  port: number;
  protocol: string;
  anonymity: string;
  location: string;
  provider: string;
}

// 代理池缓存
let proxyCache: ProxyInfo[] = [];
let lastLoadTime = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5分钟缓存
const FAILURE_COOLDOWN_MS = 60 * 60 * 1000; // 失败后冷却1小时
const PROXY_FETCH_TIMEOUT_MS = 15_000;

interface ProxyHealth {
  failures: number;
  disabledUntil: number;
  lastError?: string;
}

const proxyHealth = new Map<string, ProxyHealth>();

function proxyKey(proxy: ProxyInfo): string {
  return `${proxy.ip}:${proxy.port}`;
}

function getAvailableCandidates(proxies: ProxyInfo[]): ProxyInfo[] {
  const now = Date.now();
  return proxies.filter((proxy) => {
    const health = proxyHealth.get(proxyKey(proxy));
    return !health || health.disabledUntil <= now;
  });
}

function getNextProxyRecoveryMs(proxies: ProxyInfo[]): number | null {
  const now = Date.now();
  let nextRecovery: number | null = null;

  for (const proxy of proxies) {
    const health = proxyHealth.get(proxyKey(proxy));
    if (!health || health.disabledUntil <= now) return 0;
    if (nextRecovery === null || health.disabledUntil < nextRecovery) {
      nextRecovery = health.disabledUntil;
    }
  }

  return nextRecovery === null ? null : Math.max(nextRecovery - now, 0);
}

function errorToMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 从文件解析代理列表
 */
function parseProxyFile(filePath: string): ProxyInfo[] {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.split('\n');
    const proxies: ProxyInfo[] = [];
    
    for (const line of lines) {
      // 跳过注释和空行
      if (!line.trim() || line.startsWith('#') || line.startsWith('-') || line.startsWith('*')) {
        continue;
      }
      
      // 解析格式: 
      // 1. IP:PORT - 位置 (提供商) [匿名级别]
      // 2. 序号. IP:PORT - 位置 (提供商) [匿名级别]
      // 例如: 
      //   192.0.2.10:8080 - 北京市 (阿里云)
      //   1. 192.0.2.10:8080 - 北京市 (阿里云)
      const match = line.match(/^(?:\d+\.\s*)?(\d+\.\d+\.\d+\.\d+):(\d+)\s*-\s*(.+?)\s*\((.+?)\)(?:\s*\[(.+?)\])?/);
      if (match) {
        const [, ip, port, location, provider, anonymity] = match;
        proxies.push({
          ip,
          port: parseInt(port, 10),
          protocol: 'HTTP', // 文件中主要是 HTTP 代理
          anonymity: anonymity || '高匿',
          location: location.trim(),
          provider: provider.trim()
        });
      }
    }
    
    return proxies;
  } catch (error) {
    console.error('[Local Proxy] 解析代理文件失败:', error);
    return [];
  }
}

/**
 * 获取代理列表
 */
export function getProxyList(): ProxyInfo[] {
  const now = Date.now();
  
  // 使用缓存
  if (proxyCache.length > 0 && now - lastLoadTime < CACHE_TTL) {
    return proxyCache;
  }
  
  // 读取代理文件
  const proxyFilePath = path.join(process.cwd(), 'proxy-list.txt');
  
  if (!fs.existsSync(proxyFilePath)) {
    console.log('[Local Proxy] 代理文件不存在:', proxyFilePath);
    return [];
  }
  
  proxyCache = parseProxyFile(proxyFilePath);
  lastLoadTime = now;
  
  console.log(`[Local Proxy] 加载了 ${proxyCache.length} 个代理`);
  
  return proxyCache;
}

/**
 * 获取随机代理
 * 优先选择高匿代理
 */
export function getRandomProxy(preferHighAnonymity: boolean = true): ProxyInfo | null {
  const proxies = getProxyList();
  
  if (proxies.length === 0) {
    return null;
  }

  const candidates = getAvailableCandidates(proxies);
  if (candidates.length === 0) {
    const recoveryMs = getNextProxyRecoveryMs(proxies);
    const recoveryText = recoveryMs === null ? '未知' : `${Math.ceil(recoveryMs / 1000)} 秒`;
    console.log(`[Local Proxy] 所有代理都在冷却中，${recoveryText} 后恢复，不再强行重试冷却代理`);
    return null;
  }
  
  if (preferHighAnonymity) {
    // 优先选择高匿代理
    const highAnonProxies = candidates.filter(p => p.anonymity === '高匿');
    if (highAnonProxies.length > 0) {
      return highAnonProxies[Math.floor(Math.random() * highAnonProxies.length)];
    }
  }
  
  // 随机选择
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/**
 * 记录代理失败并短期熔断，避免反复选中坏代理
 */
export function reportProxyFailure(proxy: ProxyInfo, error: unknown): void {
  const key = proxyKey(proxy);
  const previous = proxyHealth.get(key);
  const failures = (previous?.failures || 0) + 1;
  const disabledUntil = Date.now() + FAILURE_COOLDOWN_MS;
  const lastError = errorToMessage(error);

  proxyHealth.set(key, { failures, disabledUntil, lastError });
  console.log(
    `[Local Proxy] 代理 ${key} 失败 ${failures} 次，冷却 ${Math.round(FAILURE_COOLDOWN_MS / 60000)} 分钟: ${lastError}`
  );
}

/**
 * 记录代理成功，清除之前的失败状态
 */
export function reportProxySuccess(proxy: ProxyInfo): void {
  const key = proxyKey(proxy);
  if (proxyHealth.delete(key)) {
    console.log(`[Local Proxy] 代理 ${key} 恢复可用，已清除冷却状态`);
  }
}

/**
 * 使用代理发送请求
 */
export async function fetchWithProxy(url: string, proxy: ProxyInfo): Promise<ProxyFetchResponse> {
  const proxyUrl = `${proxy.protocol.toLowerCase()}://${proxy.ip}:${proxy.port}`;
  
  console.log(`[Local Proxy] 使用代理 ${proxyUrl} (${proxy.location}) 请求 ${url}`);
  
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
    signal: AbortSignal.timeout(PROXY_FETCH_TIMEOUT_MS),
  });
  
  return response;
}

/**
 * 测试代理是否可用
 */
export async function testProxy(proxy: ProxyInfo, testUrl: string = 'https://httpbin.org/ip'): Promise<boolean> {
  try {
    const startTime = Date.now();
    const response = await fetchWithProxy(testUrl, proxy);
    const elapsed = Date.now() - startTime;
    
    if (response.ok) {
      console.log(`[Local Proxy] 代理 ${proxy.ip}:${proxy.port} 可用, 响应时间: ${elapsed}ms`);
      reportProxySuccess(proxy);
      return true;
    }
    
    reportProxyFailure(proxy, `HTTP ${response.status}`);
    return false;
  } catch (error) {
    console.log(`[Local Proxy] 代理 ${proxy.ip}:${proxy.port} 不可用:`, error);
    reportProxyFailure(proxy, error);
    return false;
  }
}

/**
 * 获取可用代理列表（测试后）
 */
export async function getAvailableProxies(maxCount: number = 10): Promise<ProxyInfo[]> {
  const proxies = getProxyList();
  const available: ProxyInfo[] = [];
  
  // 随机打乱顺序
  const shuffled = proxies.sort(() => Math.random() - 0.5);
  
  // 测试前 20 个代理
  const testPromises = shuffled.slice(0, 20).map(async (proxy) => {
    const isAvailable = await testProxy(proxy);
    return { proxy, isAvailable };
  });
  
  const results = await Promise.all(testPromises);
  
  for (const { proxy, isAvailable } of results) {
    if (isAvailable && available.length < maxCount) {
      available.push(proxy);
    }
  }
  
  return available;
}
