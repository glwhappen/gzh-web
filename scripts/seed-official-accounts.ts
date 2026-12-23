/**
 * 批量搜索公众号（通过线上公开 API），用于扩充 official_accounts 缓存数量。
 *
 * 用法：
 *   pnpm tsx scripts/seed-official-accounts.ts --base https://gzh.glwsq.cn --target 20000
 *
 * 注意：
 * - 该脚本通过调用 `POST /api/accounts/search` 触发上游搜索，并依赖服务端自行写库/缓存。
 * - 为避免触发风控，默认带随机延迟（可调）。
 */

import fs from 'node:fs';
import path from 'node:path';

type Json = Record<string, unknown>;

function getArg(name: string, fallback?: string) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const value = process.argv[idx + 1];
  if (!value || value.startsWith('--')) return fallback;
  return value;
}

function hasFlag(name: string) {
  return process.argv.includes(`--${name}`);
}

function toInt(value: string | undefined, fallback: number) {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

async function sleep(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchJson(url: string, init?: RequestInit, timeoutMs: number = 30_000): Promise<Json> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    const text = await resp.text();
    let json: Json;
    try {
      json = JSON.parse(text) as Json;
    } catch {
      throw new Error(`Non-JSON response (${resp.status}): ${text.slice(0, 200)}`);
    }
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${JSON.stringify(json).slice(0, 400)}`);
    }
    return json;
  } finally {
    clearTimeout(timeout);
  }
}

async function getTotalAccounts(baseUrl: string) {
  const url = `${baseUrl}/api/accounts/list?page=1&pageSize=1`;
  const json = await fetchJson(url, undefined, 20_000);
  const pagination = (json.pagination ?? {}) as Json;
  const total = Number(pagination.total ?? 0);
  return Number.isFinite(total) ? total : 0;
}

function buildKeywordSeedList(): string[] {
  const provinces = [
    '北京','上海','天津','重庆','河北','山西','辽宁','吉林','黑龙江','江苏','浙江','安徽','福建','江西','山东','河南','湖北','湖南','广东','海南',
    '四川','贵州','云南','陕西','甘肃','青海','台湾','内蒙古','广西','西藏','宁夏','新疆','香港','澳门',
  ];

  const industries = [
    '科技','教育','财经','汽车','房产','医疗','健康','母婴','美食','旅游','摄影','设计','职场','招聘','互联网','AI','数码','游戏','体育','篮球','足球',
    '法律','政务','新闻','日报','晚报','观察','研究','协会','学会','高校','大学','中学','小学','医院','银行','保险','证券','基金','投研',
  ];

  const citySuffix = ['发布','融媒体','日报','晚报','新闻','生活','交通','公安','消防','教育','文旅','人才','招聘'];
  const orgSuffix = ['大学','学院','医院','中心','协会','学会','研究院','实验室','科技','财经'];

  const base: string[] = [];

  // 高覆盖基础词
  base.push(
    '公众号', '订阅号', '服务号', '官方', '资讯', '热点', '行业', '指南', '手册', '社群',
    '深圳', '广州', '杭州', '南京', '苏州', '成都', '武汉', '西安', '长沙', '郑州', '青岛',
  );

  for (const p of provinces) {
    base.push(p);
    for (const s of citySuffix) base.push(`${p}${s}`);
    for (const s of orgSuffix) base.push(`${p}${s}`);
  }

  for (const i of industries) {
    base.push(i);
    base.push(`${i}资讯`);
    base.push(`${i}日报`);
    base.push(`${i}协会`);
  }

  // A-Z + 常见后缀（覆盖大量英文缩写号）
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const letterSuffix = ['科技', '财经', '教育', '招聘', '设计', '研究', '资讯', '课堂'];
  for (const ch of letters) {
    base.push(ch);
    for (const s of letterSuffix) base.push(`${ch}${s}`);
  }

  // 去重 + 清理
  return Array.from(new Set(base.map(s => s.trim()).filter(Boolean)));
}

function loadState(stateFile: string): { done: Set<string> } {
  try {
    const raw = fs.readFileSync(stateFile, 'utf8');
    const json = JSON.parse(raw) as { done?: string[] };
    return { done: new Set((json.done ?? []).filter(Boolean)) };
  } catch {
    return { done: new Set() };
  }
}

function saveState(stateFile: string, state: { done: Set<string> }) {
  const dir = path.dirname(stateFile);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ done: Array.from(state.done) }, null, 2));
}

async function main() {
  const baseUrl = (getArg('base', 'https://gzh.glwsq.cn') ?? 'https://gzh.glwsq.cn').replace(/\/$/, '');
  const target = toInt(getArg('target'), 20_000);
  const delayMinMs = toInt(getArg('delayMinMs'), 2000);
  const delayMaxMs = toInt(getArg('delayMaxMs'), 6000);
  const maxRequests = toInt(getArg('maxRequests'), 2000);
  const stateFile = getArg('stateFile', '.cache/seed-official-accounts.state.json')!;
  const forceSync = hasFlag('forceSync');

  const state = loadState(stateFile);
  const keywords = buildKeywordSeedList().filter(k => !state.done.has(k));

  const initialTotal = await getTotalAccounts(baseUrl);
  console.log(`[seed] base=${baseUrl}`);
  console.log(`[seed] currentTotal=${initialTotal}, target=${target}, pendingKeywords=${keywords.length}`);

  let total = initialTotal;
  let requests = 0;

  for (const keyword of keywords) {
    if (total >= target) break;
    if (requests >= maxRequests) break;

    const body = {
      keyword,
      page: 1,
      pageSize: 20,
      ...(forceSync ? { forceSync: true } : {}),
    };

    try {
      const json = await fetchJson(`${baseUrl}/api/accounts/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, 60_000);

      const ok = Boolean(json.success);
      const source = String(json.source ?? 'unknown');
      const count = Array.isArray(json.data) ? json.data.length : 0;
      console.log(`[seed] #${requests + 1} keyword=${JSON.stringify(keyword)} ok=${ok} source=${source} results=${count}`);

      state.done.add(keyword);
      saveState(stateFile, state);

      requests++;

      // 每 20 次检查一次总量（减少 list 接口压力）
      if (requests % 20 === 0) {
        total = await getTotalAccounts(baseUrl);
        console.log(`[seed] progress total=${total}/${target} (+${total - initialTotal}) requests=${requests}`);
      }
    } catch (e) {
      console.error(`[seed] keyword=${JSON.stringify(keyword)} failed:`, e);
      // 失败也记入状态，避免无限重试卡死；如需重跑可删除 stateFile
      state.done.add(keyword);
      saveState(stateFile, state);
      requests++;
    }

    const delay = delayMinMs + Math.floor(Math.random() * Math.max(1, delayMaxMs - delayMinMs + 1));
    await sleep(delay);
  }

  total = await getTotalAccounts(baseUrl);
  console.log(`[seed] done total=${total}/${target} (+${total - initialTotal}) requests=${requests}`);
  console.log(`[seed] stateFile=${stateFile}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

