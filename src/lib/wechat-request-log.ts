import { getSupabaseClient } from '@/storage/database/supabase-client';
import { reportWechatResult } from '@/lib/wechat-circuit-breaker';

export type RequestType = 'search' | 'articles';

interface LogRequestParams {
	requestType: RequestType;
	accountId?: number | string;
	fakeid?: string;
	keyword?: string;
	requestUrl?: string;
	requestParams?: Record<string, unknown>;
}

interface LogRequestResult {
	responseStatus?: number;
	wechatRetCode?: number;
	wechatErrMsg?: string;
	isSuccess: boolean;
	resultCount?: number;
	durationMs: number;
	errorMessage?: string;
}

/**
 * 记录微信API请求日志
 */
export async function logWechatRequest(
	params: LogRequestParams,
	result: LogRequestResult
): Promise<void> {
	try {
		const client = getSupabaseClient();
		
		// 确保 accountId 是数字类型
		const accountId = params.accountId ? Number(params.accountId) : null;
		
		// 驱动熔断器状态机（异步，不阻塞主流程）
		reportWechatResult({ retCode: result.wechatRetCode, isSuccess: result.isSuccess }).catch(console.error);

		await client.from('wechat_request_logs').insert({
			request_type: params.requestType,
			account_id: accountId,
			fakeid: params.fakeid ?? null,
			keyword: params.keyword ?? null,
			request_url: params.requestUrl ?? null,
			request_params: params.requestParams ? JSON.stringify(params.requestParams) : null,
			response_status: result.responseStatus ?? null,
			wechat_ret_code: result.wechatRetCode ?? null,
			wechat_err_msg: result.wechatErrMsg ?? null,
			is_success: result.isSuccess,
			result_count: result.resultCount ?? null,
			duration_ms: result.durationMs,
			error_message: result.errorMessage ?? null,
		});
	} catch (error) {
		// 日志记录失败不应影响主流程
		console.error('记录微信请求日志失败:', error);
	}
}

/**
 * 包装微信请求，自动记录日志
 */
export async function withRequestLog<T>(
	params: LogRequestParams,
	fn: () => Promise<{
		success: boolean;
		data?: T;
		retCode?: number;
		errMsg?: string;
		resultCount?: number;
		error?: string;
	}>
): Promise<{
	success: boolean;
	data?: T;
	retCode?: number;
	errMsg?: string;
	resultCount?: number;
	error?: string;
}> {
	const startTime = Date.now();
	let result: LogRequestResult;
	let response: Awaited<ReturnType<typeof fn>>;

	try {
		response = await fn();
		result = {
			wechatRetCode: response.retCode,
			wechatErrMsg: response.errMsg,
			isSuccess: response.success,
			resultCount: response.resultCount,
			durationMs: Date.now() - startTime,
			errorMessage: response.error,
		};
	} catch (error) {
		result = {
			isSuccess: false,
			durationMs: Date.now() - startTime,
			errorMessage: error instanceof Error ? error.message : '未知错误',
		};
		response = {
			success: false,
			error: result.errorMessage,
		};
	}

	// 异步记录日志，不阻塞主流程
	logWechatRequest(params, result).catch(console.error);

	return response;
}
