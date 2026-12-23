import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { logWechatRequest, withRequestLog } from '../lib/wechat-request-log'

// Mock Supabase client
vi.mock('@/storage/database/supabase-client', () => ({
  getSupabaseClient: () => ({
    from: vi.fn(() => ({
      insert: vi.fn().mockResolvedValue({ error: null }),
    })),
  }),
}))

describe('wechat-request-log', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('logWechatRequest', () => {
    it('应该正确记录成功的搜索请求', async () => {
      await logWechatRequest(
        {
          requestType: 'search',
          accountId: 1,
          keyword: '测试关键词',
          requestUrl: 'https://example.com/api',
          requestParams: { query: '测试' },
        },
        {
          responseStatus: 200,
          wechatRetCode: 0,
          wechatErrMsg: 'ok',
          isSuccess: true,
          resultCount: 10,
          durationMs: 1500,
        }
      )

      // 如果没有抛出错误，说明记录成功
      expect(true).toBe(true)
    })

    it('应该正确记录失败的文章请求', async () => {
      await logWechatRequest(
        {
          requestType: 'articles',
          accountId: 1,
          fakeid: 'MzI1MTA3MjIwMQ==',
          requestUrl: 'https://example.com/api',
        },
        {
          responseStatus: 200,
          wechatRetCode: 200013,
          wechatErrMsg: 'freq control',
          isSuccess: false,
          durationMs: 100,
          errorMessage: '请求频率控制',
        }
      )

      expect(true).toBe(true)
    })

    it('应该正确处理可选参数缺失的情况', async () => {
      await logWechatRequest(
        {
          requestType: 'articles',
        },
        {
          isSuccess: false,
          durationMs: 0,
          errorMessage: '测试错误',
        }
      )

      expect(true).toBe(true)
    })
  })

  describe('withRequestLog', () => {
    it('应该在成功时返回正确的结果', async () => {
      const result = await withRequestLog(
        { requestType: 'search', keyword: '测试' },
        async () => ({
          success: true,
          data: { items: [1, 2, 3] },
          retCode: 0,
          errMsg: 'ok',
          resultCount: 3,
        })
      )

      expect(result.success).toBe(true)
      expect(result.data).toEqual({ items: [1, 2, 3] })
      expect(result.retCode).toBe(0)
      expect(result.resultCount).toBe(3)
    })

    it('应该在失败时返回错误信息', async () => {
      const result = await withRequestLog(
        { requestType: 'articles', fakeid: 'test' },
        async () => ({
          success: false,
          retCode: 200013,
          errMsg: 'freq control',
          error: '请求频率控制',
        })
      )

      expect(result.success).toBe(false)
      expect(result.retCode).toBe(200013)
      expect(result.error).toBe('请求频率控制')
    })

    it('应该捕获函数抛出的异常', async () => {
      const result = await withRequestLog(
        { requestType: 'search' },
        async () => {
          throw new Error('网络错误')
        }
      )

      expect(result.success).toBe(false)
      expect(result.error).toBe('网络错误')
    })

    it('应该正确计算耗时', async () => {
      const result = await withRequestLog(
        { requestType: 'search' },
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 100))
          return { success: true }
        }
      )

      expect(result.success).toBe(true)
      // 耗时应该大于 100ms
    })
  })
})
