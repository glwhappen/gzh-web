/**
 * 微信 API 熔断器
 *
 * 背景：Cookie 失效或触发频率控制时，各定时任务（监听扫描、正文抓取、
 * 补文章、自动扩充）仍会按原节奏空打微信 API，既产生大量无效日志，
 * 又会加重风控。熔断器在检测到特定微信返回码时进入冷却，
 * 冷却期间所有后台任务直接跳过，不再发请求。
 *
 * 状态持久化在 app_config 表（key = wechat_circuit_breaker），
 * 重启后仍然有效。
 *
 * 触发规则：
 * - ret 200003 (invalid session)：Cookie 失效，需要人工更新。冷却 6 小时，
 *   不指数退避（冷却结束后再试一次，失败会再次触发）。
 * - ret 200013 (freq control)：频率控制。基础冷却 10 分钟，
 *   连续触发指数翻倍（10 → 20 → 40 → 80），封顶 2 小时。
 * - 任意一次请求成功：立即复位（清空失败计数、关闭熔断）。
 */

import { getSupabaseClient } from '@/storage/database/supabase-client';

const CONFIG_KEY = 'wechat_circuit_breaker';

// 微信返回码
export const RET_INVALID_SESSION = 200003;
export const RET_FREQ_CONTROL = 200013;

// 冷却参数
const INVALID_SESSION_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 小时
const FREQ_BASE_COOLDOWN_MS = 10 * 60 * 1000; // 10 分钟
const FREQ_MAX_COOLDOWN_MS = 2 * 60 * 60 * 1000; // 2 小时封顶

export interface CircuitState {
  /** 熔断截止时间的 ISO 字符串；null 表示未熔断 */
  openUntil: string | null;
  /** 连续 freq control 次数（用于指数退避） */
  consecutiveFreqFailures: number;
  /** 最近一次触发熔断的微信返回码 */
  lastRetCode: number | null;
  /** 最近一次触发原因描述 */
  reason: string | null;
  /** 状态更新时间 */
  updatedAt: string;
}

export interface CircuitStatus {
  open: boolean;
  remainingMs: number;
  reason: string | null;
  consecutiveFreqFailures: number;
}

const DEFAULT_STATE: CircuitState = {
  openUntil: null,
  consecutiveFreqFailures: 0,
  lastRetCode: null,
  reason: null,
  updatedAt: new Date().toISOString(),
};

async function readState(): Promise<CircuitState> {
  try {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('app_config')
      .select('value')
      .eq('key', CONFIG_KEY)
      .maybeSingle();

    if (error || !data?.value) return { ...DEFAULT_STATE };

    const parsed = JSON.parse(data.value);
    return { ...DEFAULT_STATE, ...parsed };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

async function writeState(state: CircuitState): Promise<void> {
  try {
    const client = getSupabaseClient();
    await client.from('app_config').upsert(
      {
        key: CONFIG_KEY,
        value: JSON.stringify(state),
        description: '微信 API 熔断器状态（由系统自动维护，请勿手工编辑）',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' },
    );
  } catch (error) {
    // 状态写失败不应影响主流程
    console.error('[熔断器] 状态写入失败:', error);
  }
}

/**
 * 查询熔断器当前状态
 */
export async function getCircuitStatus(): Promise<CircuitStatus> {
  const state = await readState();

  if (!state.openUntil) {
    return { open: false, remainingMs: 0, reason: null, consecutiveFreqFailures: state.consecutiveFreqFailures };
  }

  const remainingMs = new Date(state.openUntil).getTime() - Date.now();
  if (remainingMs <= 0) {
    return { open: false, remainingMs: 0, reason: null, consecutiveFreqFailures: state.consecutiveFreqFailures };
  }

  return {
    open: true,
    remainingMs,
    reason: state.reason,
    consecutiveFreqFailures: state.consecutiveFreqFailures,
  };
}

/**
 * 后台任务入口守卫：熔断中返回 true（应跳过本次执行）
 * 熔断中打一行日志，便于排查。
 */
export async function shouldSkipWechatWork(tag: string): Promise<boolean> {
  const status = await getCircuitStatus();
  if (!status.open) return false;

  const remainMin = Math.ceil(status.remainingMs / 60000);
  console.log(`[熔断器] ${tag} 跳过：熔断中（${status.reason}），约 ${remainMin} 分钟后恢复`);
  return true;
}

/**
 * 上报一次微信请求结果，驱动熔断器状态机。
 * 在 wechat-request-log 记录日志时统一调用，覆盖所有走了日志的微信请求。
 */
export async function reportWechatResult(params: {
  retCode?: number | null;
  isSuccess: boolean;
}): Promise<void> {
  const { retCode, isSuccess } = params;

  // 成功：复位
  if (isSuccess) {
    const state = await readState();
    if (state.openUntil || state.consecutiveFreqFailures > 0) {
      console.log('[熔断器] 请求成功，熔断器复位');
      await writeState({ ...DEFAULT_STATE, updatedAt: new Date().toISOString() });
    }
    return;
  }

  // Cookie 失效：长冷却，需要人工介入
  if (retCode === RET_INVALID_SESSION) {
    const openUntil = new Date(Date.now() + INVALID_SESSION_COOLDOWN_MS).toISOString();
    console.error(`[熔断器] 检测到 invalid session (200003)，熔断 6 小时至 ${openUntil}。请更新微信账号 Cookie`);
    await writeState({
      openUntil,
      consecutiveFreqFailures: 0,
      lastRetCode: retCode,
      reason: 'Cookie 失效 (invalid session)，需更新账号配置',
      updatedAt: new Date().toISOString(),
    });
    return;
  }

  // 频率控制：指数退避
  if (retCode === RET_FREQ_CONTROL) {
    const state = await readState();
    const failures = state.consecutiveFreqFailures + 1;
    const cooldownMs = Math.min(
      FREQ_BASE_COOLDOWN_MS * Math.pow(2, failures - 1),
      FREQ_MAX_COOLDOWN_MS,
    );
    const openUntil = new Date(Date.now() + cooldownMs).toISOString();
    console.warn(
      `[熔断器] 检测到 freq control (200013)，第 ${failures} 次连续触发，冷却 ${Math.round(cooldownMs / 60000)} 分钟至 ${openUntil}`,
    );
    await writeState({
      openUntil,
      consecutiveFreqFailures: failures,
      lastRetCode: retCode,
      reason: `频率控制 (freq control)，连续 ${failures} 次`,
      updatedAt: new Date().toISOString(),
    });
  }
}
