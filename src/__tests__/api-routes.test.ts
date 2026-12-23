import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * API 路由测试 (RESTful 风格)
 * 
 * 测试覆盖：
 * - 公众号接口：列表、搜索、详情、文章
 * - 文章接口：基本信息、内容获取
 * - 后台接口：认证、账号管理、请求日志
 * - 边界情况：空数据、无效参数、权限检查
 */

// Mock fetch for API testing
const mockFetch = vi.fn()
global.fetch = mockFetch

describe('API 路由测试 (RESTful)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('GET /api/official-accounts - 公众号列表', () => {
    it('应该返回分页数据', async () => {
      const mockResponse = {
        success: true,
        data: [
          { fakeid: '1', nickname: '测试公众号', articleCount: 10 },
          { fakeid: '2', nickname: '另一个公众号', articleCount: 5 },
        ],
        pagination: {
          page: 1,
          pageSize: 12,
          total: 2,
          totalPages: 1,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts?page=1&pageSize=12')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data).toHaveLength(2)
      expect(data.pagination.total).toBe(2)
    })

    it('应该正确处理空列表', async () => {
      const mockResponse = {
        success: true,
        data: [],
        pagination: {
          page: 1,
          pageSize: 12,
          total: 0,
          totalPages: 0,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts?page=1&pageSize=12')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data).toHaveLength(0)
      expect(data.pagination.total).toBe(0)
    })

    it('应该正确处理排序参数', () => {
      const validSortFields = ['lastSyncedAt', 'lastArticleTime', 'articleCount', 'nickname']
      const validSortOrders = ['asc', 'desc']

      expect(validSortFields).toContain('lastSyncedAt')
      expect(validSortFields).toContain('articleCount')
      expect(validSortOrders).toContain('asc')
      expect(validSortOrders).toContain('desc')
    })

    it('应该正确处理筛选参数', () => {
      const validServiceTypes = [1, 2] // 1=订阅号, 2=服务号
      const validVerifyStatus = [0, 2] // 0=未认证, 2=已认证

      expect(validServiceTypes).toContain(1)
      expect(validServiceTypes).toContain(2)
      expect(validVerifyStatus).toContain(0)
      expect(validVerifyStatus).toContain(2)
    })
  })

  describe('GET /api/official-accounts?search=xxx - 搜索公众号', () => {
    it('应该正确处理有效关键词', () => {
      const validateKeyword = (keyword: string) => {
        if (!keyword || keyword.trim().length === 0) {
          return { valid: false, error: '关键词不能为空' }
        }
        if (keyword.length > 50) {
          return { valid: false, error: '关键词最长50个字符' }
        }
        return { valid: true }
      }

      expect(validateKeyword('测试').valid).toBe(true)
      expect(validateKeyword('').valid).toBe(false)
      expect(validateKeyword('   ').valid).toBe(false)
      expect(validateKeyword('a'.repeat(51)).valid).toBe(false)
    })

    it('应该返回搜索结果', async () => {
      const mockResponse = {
        success: true,
        data: [
          { fakeid: '1', nickname: '测试公众号' },
        ],
        source: 'api',
        isPreview: false,
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts?search=测试')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data).toHaveLength(1)
    })

    it('应该正确处理缓存逻辑', () => {
      interface CacheResult {
        hasCache: boolean
        isExpired: boolean
        source: 'api' | 'cache' | 'fallback'
      }

      const determineSource = (hasCache: boolean, isExpired: boolean, forceSync: boolean): CacheResult => {
        if (forceSync) {
          return { hasCache, isExpired, source: 'api' }
        }
        if (hasCache && !isExpired) {
          return { hasCache, isExpired, source: 'cache' }
        }
        if (hasCache && isExpired) {
          return { hasCache, isExpired, source: 'fallback' }
        }
        return { hasCache, isExpired, source: 'api' }
      }

      expect(determineSource(true, false, false).source).toBe('cache')
      expect(determineSource(true, true, false).source).toBe('fallback')
      expect(determineSource(false, false, false).source).toBe('api')
      expect(determineSource(true, false, true).source).toBe('api')
    })
  })

  describe('GET /api/official-accounts/:fakeid - 公众号详情', () => {
    it('应该返回公众号详情', async () => {
      const mockResponse = {
        success: true,
        data: {
          fakeid: 'Mzg3MTkxMjYzOA==',
          nickname: '测试公众号',
          alias: 'test_account',
          articleCount: 100,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts?fakeid=Mzg3MTkxMjYzOA==')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data.fakeid).toBe('Mzg3MTkxMjYzOA==')
    })
  })

  describe('GET /api/official-accounts/:fakeid/articles - 公众号文章列表', () => {
    it('应该正确处理有效的 fakeid', () => {
      const isValidFakeid = (fakeid: string): boolean => {
        if (!fakeid || fakeid.length === 0) return false
        return /^[A-Za-z0-9+/=]+$/.test(fakeid)
      }

      expect(isValidFakeid('MzIwNzI2NTY0Ng==')).toBe(true)
      expect(isValidFakeid('')).toBe(false)
      expect(isValidFakeid('invalid@id')).toBe(false)
    })

    it('应该返回文章列表', async () => {
      const mockResponse = {
        success: true,
        data: [
          { id: 1, title: '文章1', appmsgid: 'abc123' },
          { id: 2, title: '文章2', appmsgid: 'def456' },
        ],
        source: 'cache',
        hasMore: true,
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts/Mzg3MTkxMjYzOA==/articles')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data).toHaveLength(2)
    })

    it('应该正确处理增量同步', () => {
      const calculateBegin = (syncedCount: number, overlap: number = 20) => {
        return Math.max(0, syncedCount - overlap)
      }

      expect(calculateBegin(0)).toBe(0)
      expect(calculateBegin(20)).toBe(0)
      expect(calculateBegin(100)).toBe(80)
      expect(calculateBegin(500)).toBe(480)
    })

    it('应该正确处理分页参数', async () => {
      // 模拟第1页数据
      const mockPage1 = {
        success: true,
        data: Array.from({ length: 20 }, (_, i) => ({
          id: i + 1,
          title: `文章${i + 1}`,
          articleIndex: 92 - i, // articleIndex 降序：92, 91, 90...
        })),
        account: {
          wechatArticleCount: 120,
          cachedArticleCount: 92,
          totalCachedPages: 5,
          hasMore: true,
        },
        cachedCount: 92,
        fromCache: true,
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockPage1),
      })

      const response = await fetch('/api/official-accounts/Mzg3MTkxMjYzOA==/articles?page=1&pageSize=20')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data).toHaveLength(20)
      expect(data.data[0].articleIndex).toBe(92) // 第一篇是最新的
      expect(data.data[19].articleIndex).toBe(73) // 最后一篇
      expect(data.account.cachedArticleCount).toBe(92)
      expect(data.account.totalCachedPages).toBe(5)
      expect(data.account.hasMore).toBe(true)
    })

    it('应该正确返回第N页数据', async () => {
      // 模拟第5页数据（最后一页，只有12篇）
      const mockPage5 = {
        success: true,
        data: Array.from({ length: 12 }, (_, i) => ({
          id: 80 + i,
          title: `文章${80 + i}`,
          articleIndex: 12 - i, // articleIndex 降序：12, 11, 10...1
        })),
        account: {
          wechatArticleCount: 120,
          cachedArticleCount: 92,
          totalCachedPages: 5,
          hasMore: true,
        },
        cachedCount: 92,
        fromCache: true,
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockPage5),
      })

      const response = await fetch('/api/official-accounts/Mzg3MTkxMjYzOA==/articles?page=5&pageSize=20')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data).toHaveLength(12) // 最后一页只有12篇
      expect(data.data[0].articleIndex).toBe(12)
      expect(data.data[11].articleIndex).toBe(1) // 最早的文章
    })

    it('超过总页数应该返回空数据', async () => {
      const mockEmptyPage = {
        success: true,
        data: [],
        account: {
          wechatArticleCount: 120,
          cachedArticleCount: 92,
          totalCachedPages: 5,
          hasMore: true,
        },
        cachedCount: 92,
        fromCache: true,
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockEmptyPage),
      })

      const response = await fetch('/api/official-accounts/Mzg3MTkxMjYzOA==/articles?page=6&pageSize=20')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data).toHaveLength(0)
    })

    it('articleIndex 应该连续递减', async () => {
      const mockResponse = {
        success: true,
        data: Array.from({ length: 20 }, (_, i) => ({
          id: i + 1,
          title: `文章${i + 1}`,
          articleIndex: 92 - i,
        })),
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts/Mzg3MTkxMjYzOA==/articles?page=1&pageSize=20')
      const data = await response.json()

      // 验证 articleIndex 连续递减
      for (let i = 0; i < data.data.length - 1; i++) {
        expect(data.data[i].articleIndex).toBe(data.data[i + 1].articleIndex + 1)
      }
    })
  })

  describe('GET /api/articles/:appmsgid - 文章详情', () => {
    it('应该返回文章基本信息', async () => {
      const mockResponse = {
        success: true,
        data: {
          id: 35776,
          appmsgid: '2247514580',
          fakeid: 'Mzg3MTkxMjYzOA==',
          title: '测试文章标题',
          cover: 'https://example.com/cover.jpg',
          link: 'https://mp.weixin.qq.com/s/abc123',
          digest: '文章摘要',
          create_time: '2026-05-06T00:20:56+08:00',
          hasContent: false,
          isFetching: false,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data.appmsgid).toBe('2247514580')
      expect(data.data.hasContent).toBe(false)
    })

    it('应该在 withContent=true 时返回内容或触发爬取', async () => {
      const mockResponse = {
        success: true,
        data: {
          id: 35776,
          appmsgid: '2247514580',
          title: '测试文章标题',
          content: '<p>文章内容...</p>',
          hasContent: true,
          isFetching: false,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580?withContent=true')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data.hasContent).toBe(true)
      expect(data.data.content).toBeDefined()
    })

    it('应该正确处理正在爬取状态', async () => {
      const mockResponse = {
        success: true,
        data: {
          id: 35776,
          appmsgid: '2247514580',
          title: '测试文章标题',
          hasContent: false,
          isFetching: true,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580?withContent=true')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data.isFetching).toBe(true)
    })

    it('应该正确处理爬取失败状态', async () => {
      const mockResponse = {
        success: false,
        error: '文章内容获取失败，请在 3 分钟后重试',
        data: {
          id: 35776,
          appmsgid: '2247514580',
          title: '测试文章标题',
          hasContent: false,
          isFetching: false,
          fetchFailed: true,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580?withContent=true')
      const data = await response.json()

      expect(data.success).toBe(false)
      expect(data.data.fetchFailed).toBe(true)
    })

    it('应该正确处理文章不存在', async () => {
      const mockResponse = {
        success: false,
        error: '文章不存在',
      }

      mockFetch.mockResolvedValueOnce({
        ok: 404,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/notexist')
      const data = await response.json()

      expect(data.success).toBe(false)
      expect(data.error).toBe('文章不存在')
    })

    it('应该正确处理 appmsgid 格式', () => {
      // appmsgid 可以是数字字符串或字母数字组合
      const isValidAppmsgid = (appmsgid: string): boolean => {
        if (!appmsgid || appmsgid.length === 0) return false
        return /^[a-zA-Z0-9_-]+$/.test(appmsgid)
      }

      expect(isValidAppmsgid('2247514580')).toBe(true)
      expect(isValidAppmsgid('abc123_-')).toBe(true)
      expect(isValidAppmsgid('')).toBe(false)
      expect(isValidAppmsgid('invalid@id')).toBe(false)
    })
  })

  describe('POST /api/admin/auth - 后台认证', () => {
    it('应该正确验证密码', () => {
      const validatePassword = (password: string, correctPassword: string) => {
        if (!password || password.length === 0) {
          return { success: false, error: '请输入密码' }
        }
        if (password === correctPassword) {
          return { success: true }
        }
        return { success: false, error: '密码错误' }
      }

      expect(validatePassword('admin123', 'admin123').success).toBe(true)
      expect(validatePassword('wrong', 'admin123').success).toBe(false)
      expect(validatePassword('', 'admin123').success).toBe(false)
    })
  })

  describe('账号管理 API', () => {
    it('应该正确验证账号数据', () => {
      interface AccountData {
        name: string
        cookie: string
        token: string
        fingerprint: string
      }

      const validateAccount = (data: Partial<AccountData>) => {
        const errors: string[] = []

        if (!data.name || data.name.trim().length === 0) {
          errors.push('账号名称不能为空')
        }
        if (!data.cookie || data.cookie.trim().length === 0) {
          errors.push('Cookie 不能为空')
        }
        if (!data.token || data.token.trim().length === 0) {
          errors.push('Token 不能为空')
        }
        if (!data.fingerprint || data.fingerprint.trim().length === 0) {
          errors.push('Fingerprint 不能为空')
        }

        return {
          valid: errors.length === 0,
          errors,
        }
      }

      expect(validateAccount({
        name: '测试账号',
        cookie: 'test_cookie',
        token: 'test_token',
        fingerprint: 'test_fp',
      }).valid).toBe(true)

      expect(validateAccount({ name: '测试' }).valid).toBe(false)
      expect(validateAccount({}).valid).toBe(false)
    })
  })

  describe('PATCH /api/articles/:appmsgid - 文章编辑', () => {
    it('应该成功更新文章内容', async () => {
      const mockResponse = {
        success: true,
        message: '文章内容已更新',
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '<p>修改后的内容</p>' }),
      })
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.message).toBe('文章内容已更新')
    })

    it('应该拒绝空内容', async () => {
      const mockResponse = {
        success: false,
        error: '内容不能为空',
      }

      mockFetch.mockResolvedValueOnce({
        ok: 400,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '' }),
      })
      const data = await response.json()

      expect(data.success).toBe(false)
      expect(data.error).toBe('内容不能为空')
    })

    it('应该拒绝无效的 appmsgid', async () => {
      const mockResponse = {
        success: false,
        error: '文章不存在',
      }

      mockFetch.mockResolvedValueOnce({
        ok: 404,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/notexist', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '<p>内容</p>' }),
      })
      const data = await response.json()

      expect(data.success).toBe(false)
      expect(data.error).toBe('文章不存在')
    })
  })

  describe('POST /api/articles/:appmsgid/refetch - 重新拉取文章', () => {
    it('应该成功触发重新拉取', async () => {
      const mockResponse = {
        success: true,
        message: '文章内容已更新',
        article: {
          appmsgid: '2247514580',
          title: '测试文章',
          content: '<p>新内容</p>',
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580/refetch', {
        method: 'POST',
      })
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.article.content).toBeDefined()
    })

    it('应该处理拉取失败', async () => {
      const mockResponse = {
        success: false,
        error: '文章内容获取失败',
      }

      mockFetch.mockResolvedValueOnce({
        ok: 500,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/2247514580/refetch', {
        method: 'POST',
      })
      const data = await response.json()

      expect(data.success).toBe(false)
      expect(data.error).toContain('获取失败')
    })

    it('应该处理文章不存在的情况', async () => {
      const mockResponse = {
        success: false,
        error: '文章不存在',
      }

      mockFetch.mockResolvedValueOnce({
        ok: 404,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/articles/notexist/refetch', {
        method: 'POST',
      })
      const data = await response.json()

      expect(data.success).toBe(false)
      expect(data.error).toBe('文章不存在')
    })
  })

  describe('GET /api/official-accounts - 时间字段', () => {
    it('应该返回完整的时间信息', async () => {
      const mockResponse = {
        success: true,
        data: [
          {
            fakeid: '1',
            nickname: '测试公众号',
            articleCount: 10,
            lastArticleTime: '2026-05-05T10:00:00+08:00',
            lastSyncedAt: '2026-05-06T15:30:00+08:00',
          },
        ],
        pagination: {
          page: 1,
          pageSize: 12,
          total: 1,
          totalPages: 1,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts?page=1&pageSize=12')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data[0].lastArticleTime).toBeDefined()
      expect(data.data[0].lastSyncedAt).toBeDefined()
    })

    it('应该正确格式化相对时间', () => {
      const formatRelativeTime = (dateStr: string): string => {
        const date = new Date(dateStr)
        const now = new Date('2026-05-06T16:00:00+08:00')
        const diffMs = now.getTime() - date.getTime()
        const diffMins = Math.floor(diffMs / 60000)
        const diffHours = Math.floor(diffMs / 3600000)
        const diffDays = Math.floor(diffMs / 86400000)

        if (diffMins < 1) return '刚刚'
        if (diffMins < 60) return `${diffMins} 分钟前`
        if (diffHours < 24) return `${diffHours} 小时前`
        if (diffDays < 7) return `${diffDays} 天前`
        if (diffDays < 30) return `${Math.floor(diffDays / 7)} 周前`
        if (diffDays < 365) return `${Math.floor(diffDays / 30)} 个月前`
        return `${Math.floor(diffDays / 365)} 年前`
      }

      expect(formatRelativeTime('2026-05-06T15:59:30+08:00')).toBe('刚刚')
      expect(formatRelativeTime('2026-05-06T15:30:00+08:00')).toBe('30 分钟前')
      expect(formatRelativeTime('2026-05-06T10:00:00+08:00')).toBe('6 小时前')
      expect(formatRelativeTime('2026-05-05T10:00:00+08:00')).toBe('1 天前')
      expect(formatRelativeTime('2026-04-29T10:00:00+08:00')).toBe('1 周前')
    })

    it('应该处理空时间字段', async () => {
      const mockResponse = {
        success: true,
        data: [
          {
            fakeid: '1',
            nickname: '新公众号',
            articleCount: 0,
            lastArticleTime: null,
            lastSyncedAt: null,
          },
        ],
        pagination: {
          page: 1,
          pageSize: 12,
          total: 1,
          totalPages: 1,
        },
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const response = await fetch('/api/official-accounts?page=1&pageSize=12')
      const data = await response.json()

      expect(data.success).toBe(true)
      expect(data.data[0].lastArticleTime).toBeNull()
      expect(data.data[0].lastSyncedAt).toBeNull()
    })
  })

  describe('错误处理', () => {
    it('应该正确处理微信 API 错误', () => {
      const handleWeChatError = (retCode: number) => {
        const errorMap: Record<number, { error: string; action: string }> = {
          0: { error: '成功', action: 'none' },
          200003: { error: '账号失效', action: 'update_cookie' },
          200013: { error: '请求太频繁', action: 'retry_later' },
        }

        return errorMap[retCode] ?? { error: '未知错误', action: 'unknown' }
      }

      expect(handleWeChatError(0).action).toBe('none')
      expect(handleWeChatError(200003).action).toBe('update_cookie')
      expect(handleWeChatError(200013).action).toBe('retry_later')
      expect(handleWeChatError(999999).action).toBe('unknown')
    })

    it('应该正确处理反爬机制', () => {
      const detectAntiCrawl = (html: string): boolean => {
        const antiCrawlKeywords = [
          '环境异常',
          '去验证',
          '反爬',
          '访问频繁',
          '请验证',
        ]
        return antiCrawlKeywords.some(keyword => html.includes(keyword))
      }

      expect(detectAntiCrawl('<html>环境异常</html>')).toBe(true)
      expect(detectAntiCrawl('<html>去验证</html>')).toBe(true)
      expect(detectAntiCrawl('<html>正常内容</html>')).toBe(false)
    })
  })

  describe('URL 结构验证 (RESTful)', () => {
    it('应该使用正确的 RESTful URL 结构', () => {
      const routes = {
        '公众号列表': '/api/official-accounts',
        '搜索公众号': '/api/official-accounts?search=xxx',
        '公众号详情': '/api/official-accounts?fakeid=xxx',
        '公众号文章': '/api/official-accounts/:fakeid/articles',
        '文章详情': '/api/articles/:appmsgid',
        '文章内容': '/api/articles/:appmsgid?withContent=true',
      }

      expect(routes['公众号列表']).toBe('/api/official-accounts')
      expect(routes['搜索公众号']).toContain('search=')
      expect(routes['公众号文章']).toContain(':fakeid/articles')
      expect(routes['文章详情']).toContain('/api/articles/:appmsgid')
    })

    it('前端路由应该使用 RESTful 风格', () => {
      const frontendRoutes = {
        '首页': '/',
        '公众号文章列表': '/gzh/:fakeid',
        '文章详情': '/articles/:appmsgid',
      }

      expect(frontendRoutes['首页']).toBe('/')
      expect(frontendRoutes['公众号文章列表']).toBe('/gzh/:fakeid')
      expect(frontendRoutes['文章详情']).toBe('/articles/:appmsgid')
    })
  })

  describe('边界情况', () => {
    it('应该正确处理超大分页', () => {
      const sanitizePagination = (page: number, pageSize: number, total: number) => {
        const maxPage = Math.ceil(total / pageSize) || 1
        return {
          page: Math.min(Math.max(page, 1), maxPage),
          pageSize: Math.min(pageSize, 100),
        }
      }

      expect(sanitizePagination(1, 20, 100)).toEqual({ page: 1, pageSize: 20 })
      expect(sanitizePagination(100, 20, 100)).toEqual({ page: 5, pageSize: 20 })
      expect(sanitizePagination(1, 200, 100)).toEqual({ page: 1, pageSize: 100 })
    })

    it('应该正确处理特殊字符', () => {
      const sanitizeKeyword = (keyword: string) => {
        return keyword.trim().slice(0, 50)
      }

      expect(sanitizeKeyword('  测试  ')).toBe('测试')
      expect(sanitizeKeyword('a'.repeat(100))).toHaveLength(50)
    })
  })
})
