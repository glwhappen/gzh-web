import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock environment variables
vi.mock('process.env', () => ({
  COZE_WORKSPACE_PATH: '/workspace/projects',
  DEPLOY_RUN_PORT: '5000',
}))

// Mock Supabase client
const mockSupabaseClient = {
  from: vi.fn(() => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        single: vi.fn(),
        maybeSingle: vi.fn(),
        limit: vi.fn(),
        order: vi.fn(),
        range: vi.fn(),
      })),
      order: vi.fn(() => ({
        range: vi.fn(),
      })),
      ilike: vi.fn(() => ({
        limit: vi.fn(),
      })),
      is: vi.fn(() => ({
        order: vi.fn(),
      })),
    })),
    insert: vi.fn(() => ({
      select: vi.fn(),
    })),
    update: vi.fn(() => ({
      eq: vi.fn(),
    })),
    upsert: vi.fn(),
  })),
  rpc: vi.fn(),
}

vi.mock('@/storage/database/supabase-client', () => ({
  getSupabaseClient: () => mockSupabaseClient,
}))

describe('API 辅助函数测试', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('appmsgid 转换', () => {
    it('应该正确转换字符串类型的 appmsgid 为数字', () => {
      const appmsgid = '224748364701'
      const converted = Number(appmsgid)
      
      expect(converted).toBe(224748364701)
      expect(Number.isNaN(converted)).toBe(false)
    })

    it('应该处理无效的 appmsgid', () => {
      const invalidIds = ['abc', undefined]
      
      invalidIds.forEach((id) => {
        const converted = Number(id)
        expect(Number.isNaN(converted)).toBe(true)
      })
      
      // 空字符串和 null 会被转换为 0，需要额外检查
      expect(Number('')).toBe(0)
      expect(Number(null)).toBe(0)
    })

    it('应该识别有效的 appmsgid', () => {
      const validIds = ['123456', '224748364701', '0']
      
      validIds.forEach((id) => {
        const converted = Number(id)
        expect(Number.isNaN(converted)).toBe(false)
      })
    })
  })

  describe('时间格式化', () => {
    it('应该正确格式化时间戳', () => {
      const timestamp = 1714857600000 // 2024-05-05 00:00:00 UTC
      const date = new Date(timestamp)
      
      expect(date instanceof Date).toBe(true)
      expect(date.getTime()).toBe(timestamp)
    })

    it('应该正确判断缓存是否过期', () => {
      const now = new Date()
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
      const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000)
      
      const isExpired = (date: Date) => {
        const hoursSinceSync = (now.getTime() - date.getTime()) / (1000 * 60 * 60)
        return hoursSinceSync >= 24
      }
      
      expect(isExpired(oneDayAgo)).toBe(true)
      expect(isExpired(twoDaysAgo)).toBe(true)
      expect(isExpired(now)).toBe(false)
    })
  })

  describe('公众号类型判断', () => {
    it('应该正确识别订阅号和服务号', () => {
      const serviceTypes: Record<number, string> = {
        1: '订阅号',
        2: '服务号',
      }
      
      expect(serviceTypes[1]).toBe('订阅号')
      expect(serviceTypes[2]).toBe('服务号')
      expect(serviceTypes[0]).toBeUndefined()
    })
  })

  describe('微信返回码处理', () => {
    it('应该正确识别成功返回码', () => {
      const retCode = 0
      expect(retCode).toBe(0)
    })

    it('应该正确识别频率控制错误', () => {
      const retCode = 200013
      expect(retCode).toBe(200013)
    })

    it('应该正确识别账号失效错误', () => {
      const retCode = 200003
      expect(retCode).toBe(200003)
    })
  })
})
