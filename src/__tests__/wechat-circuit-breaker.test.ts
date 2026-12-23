import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock supabase client
const mockSelect = vi.fn();
const mockEq = vi.fn();
const mockMaybeSingle = vi.fn();
const mockUpsert = vi.fn();
const mockFrom = vi.fn();

vi.mock('@/storage/database/supabase-client', () => ({
	getSupabaseClient: () => ({
		from: mockFrom,
	}),
}));

import {
	getCircuitStatus,
	reportWechatResult,
	shouldSkipWechatWork,
	RET_FREQ_CONTROL,
	RET_INVALID_SESSION,
} from '@/lib/wechat-circuit-breaker';

/** 设置 app_config 表中存储的熔断器状态 */
function setStoredState(state: Record<string, unknown> | null) {
	mockFrom.mockReturnValue({
		select: mockSelect.mockReturnValue({
			eq: mockEq.mockReturnValue({
				maybeSingle: mockMaybeSingle.mockResolvedValue({
					data: state ? { value: JSON.stringify(state) } : null,
					error: null,
				}),
			}),
		}),
		upsert: mockUpsert.mockResolvedValue({ error: null }),
	});
}

describe('微信熔断器', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('getCircuitStatus', () => {
		it('无状态时应为关闭状态', async () => {
			setStoredState(null);
			const status = await getCircuitStatus();
			expect(status.open).toBe(false);
			expect(status.remainingMs).toBe(0);
		});

		it('openUntil 在未来时应为熔断状态', async () => {
			setStoredState({
				openUntil: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
				consecutiveFreqFailures: 1,
				reason: '频率控制',
			});
			const status = await getCircuitStatus();
			expect(status.open).toBe(true);
			expect(status.remainingMs).toBeGreaterThan(29 * 60 * 1000);
			expect(status.reason).toBe('频率控制');
		});

		it('openUntil 已过时应自动视为关闭', async () => {
			setStoredState({
				openUntil: new Date(Date.now() - 1000).toISOString(),
				consecutiveFreqFailures: 3,
			});
			const status = await getCircuitStatus();
			expect(status.open).toBe(false);
			expect(status.remainingMs).toBe(0);
		});
	});

	describe('reportWechatResult', () => {
		it('请求成功时应复位熔断器', async () => {
			setStoredState({
				openUntil: new Date(Date.now() + 60000).toISOString(),
				consecutiveFreqFailures: 2,
			});
			await reportWechatResult({ isSuccess: true });
			expect(mockUpsert).toHaveBeenCalledOnce();
			const written = JSON.parse(mockUpsert.mock.calls[0][0].value);
			expect(written.openUntil).toBeNull();
			expect(written.consecutiveFreqFailures).toBe(0);
		});

		it('成功且本来就没有熔断时不写库', async () => {
			setStoredState(null);
			await reportWechatResult({ isSuccess: true });
			expect(mockUpsert).not.toHaveBeenCalled();
		});

		it('freq control 首次触发冷却 10 分钟', async () => {
			setStoredState(null);
			const before = Date.now();
			await reportWechatResult({ isSuccess: false, retCode: RET_FREQ_CONTROL });
			expect(mockUpsert).toHaveBeenCalledOnce();
			const written = JSON.parse(mockUpsert.mock.calls[0][0].value);
			expect(written.consecutiveFreqFailures).toBe(1);
			const openMs = new Date(written.openUntil).getTime() - before;
			// 10 分钟，允许 5 秒执行误差
			expect(openMs).toBeGreaterThan(9 * 60 * 1000);
			expect(openMs).toBeLessThan(11 * 60 * 1000);
		});

		it('freq control 连续触发时指数退避', async () => {
			setStoredState({ consecutiveFreqFailures: 2, openUntil: null });
			const before = Date.now();
			await reportWechatResult({ isSuccess: false, retCode: RET_FREQ_CONTROL });
			const written = JSON.parse(mockUpsert.mock.calls[0][0].value);
			expect(written.consecutiveFreqFailures).toBe(3);
			const openMs = new Date(written.openUntil).getTime() - before;
			// 第 3 次 = 10min * 2^2 = 40 分钟
			expect(openMs).toBeGreaterThan(39 * 60 * 1000);
			expect(openMs).toBeLessThan(41 * 60 * 1000);
		});

		it('freq control 退避封顶 2 小时', async () => {
			setStoredState({ consecutiveFreqFailures: 10, openUntil: null });
			const before = Date.now();
			await reportWechatResult({ isSuccess: false, retCode: RET_FREQ_CONTROL });
			const written = JSON.parse(mockUpsert.mock.calls[0][0].value);
			const openMs = new Date(written.openUntil).getTime() - before;
			expect(openMs).toBeLessThanOrEqual(2 * 60 * 60 * 1000 + 5000);
		});

		it('invalid session 触发 6 小时熔断', async () => {
			setStoredState(null);
			const before = Date.now();
			await reportWechatResult({ isSuccess: false, retCode: RET_INVALID_SESSION });
			const written = JSON.parse(mockUpsert.mock.calls[0][0].value);
			expect(written.lastRetCode).toBe(RET_INVALID_SESSION);
			const openMs = new Date(written.openUntil).getTime() - before;
			expect(openMs).toBeGreaterThan(5.9 * 60 * 60 * 1000);
			expect(openMs).toBeLessThan(6.1 * 60 * 60 * 1000);
		});

		it('其他返回码不触发熔断', async () => {
			setStoredState(null);
			await reportWechatResult({ isSuccess: false, retCode: 200040 });
			expect(mockUpsert).not.toHaveBeenCalled();
		});
	});

	describe('shouldSkipWechatWork', () => {
		it('未熔断时返回 false', async () => {
			setStoredState(null);
			expect(await shouldSkipWechatWork('Test')).toBe(false);
		});

		it('熔断中返回 true', async () => {
			setStoredState({
				openUntil: new Date(Date.now() + 60000).toISOString(),
				reason: '频率控制',
			});
			expect(await shouldSkipWechatWork('Test')).toBe(true);
		});
	});
});
