import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * 文章同步循环安全测试
 * 
 * 测试目标：确保文章同步循环在各种情况下都能正确终止
 * 防止无限循环导致重复请求
 */

// 模拟配置常量
const MAX_ARTICLES_PER_SYNC = 500
const REQUEST_INTERVAL_MS = 3000
const PAGE_SIZE = 20

// 模拟文章数据类型
interface MockArticle {
  id: string
  title: string
  createTime: number // 时间戳
}

// 模拟微信 API 返回
interface MockWeChatResponse {
  base_resp: { ret: number }
  totalCount: number
  articles: MockArticle[]
}

/**
 * 模拟文章同步循环的核心逻辑
 * 这是实际同步函数的简化版本，用于测试
 */
async function simulateSyncLoop(params: {
  lastArticleTime: number | null
  onFetch: (begin: number, count: number) => Promise<MockWeChatResponse>
  onArticle: (article: MockArticle) => void
  checkSyncingStatus: () => Promise<boolean>
  delay?: (ms: number) => Promise<void>
}): Promise<{
  totalFetched: number
  stopReason: string
  requestCount: number
}> {
  const { lastArticleTime, onFetch, onArticle, checkSyncingStatus, delay } = params
  const allArticles: MockArticle[] = []
  let totalCount: number | null = null
  let begin = 0
  let requestCount = 0
  let stopReason = 'unknown'

  while (true) {
    // 1. 检查同步状态
    const isSyncing = await checkSyncingStatus()
    if (!isSyncing) {
      stopReason = 'syncing_stopped_externally'
      break
    }

    // 2. 获取文章
    const response = await onFetch(begin, PAGE_SIZE)
    requestCount++

    // 3. 检查 API 错误
    if (response.base_resp.ret !== 0) {
      stopReason = `api_error_${response.base_resp.ret}`
      break
    }

    // 4. 记录总数
    if (totalCount === null) {
      totalCount = response.totalCount
    }

    // 5. 处理文章
    for (const article of response.articles) {
      // 增量同步：遇到旧文章时停止
      if (lastArticleTime && article.createTime <= lastArticleTime) {
        stopReason = 'reached_old_article'
        return { totalFetched: allArticles.length, stopReason, requestCount }
      }
      
      onArticle(article)
      allArticles.push(article)
    }

    // 6. 检查是否获取完所有文章
    if (totalCount !== null && allArticles.length >= totalCount) {
      stopReason = 'all_articles_fetched'
      break
    }

    // 7. 检查返回数量是否不足
    if (response.articles.length < PAGE_SIZE) {
      stopReason = 'no_more_articles'
      break
    }

    // 8. 检查单次同步上限
    if (allArticles.length >= MAX_ARTICLES_PER_SYNC) {
      stopReason = 'max_limit_reached'
      break
    }

    // 9. 更新 begin，准备下一页
    begin += response.articles.length

    // 10. 请求间隔
    if (delay) {
      await delay(REQUEST_INTERVAL_MS)
    }
  }

  return { totalFetched: allArticles.length, stopReason, requestCount }
}

describe('文章同步循环终止条件', () => {
  describe('正常终止条件', () => {
    it('应该在获取所有文章后终止', async () => {
      const mockArticles: MockArticle[] = Array.from({ length: 50 }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      let fetchIndex = 0
      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          fetchIndex++
          return {
            base_resp: { ret: 0 },
            totalCount: mockArticles.length,
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {} // 跳过延迟
      })

      expect(result.stopReason).toBe('all_articles_fetched')
      expect(result.totalFetched).toBe(50)
    })

    it('应该在返回文章不足时终止', async () => {
      // 模拟总数未知，但返回文章不足的情况
      // 这种情况发生在 totalCount 比实际大时
      const mockArticles: MockArticle[] = Array.from({ length: 15 }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          return {
            base_resp: { ret: 0 },
            totalCount: 100, // 总数比实际大，模拟不一致的情况
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      // 当返回文章不足时，会因 no_more_articles 停止
      expect(result.stopReason).toBe('no_more_articles')
      expect(result.totalFetched).toBe(15)
    })

    it('应该达到单次同步上限时终止', async () => {
      // 模拟有 1000 篇文章
      const mockArticles: MockArticle[] = Array.from({ length: 1000 }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          return {
            base_resp: { ret: 0 },
            totalCount: mockArticles.length,
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      expect(result.stopReason).toBe('max_limit_reached')
      expect(result.totalFetched).toBe(MAX_ARTICLES_PER_SYNC)
    })
  })

  describe('增量同步终止', () => {
    it('应该在遇到旧文章时终止', async () => {
      const lastArticleTime = Date.now() - 30 * 1000 // 30秒前
      const mockArticles: MockArticle[] = Array.from({ length: 50 }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000 // 每篇文章间隔1秒
      }))

      const result = await simulateSyncLoop({
        lastArticleTime,
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          return {
            base_resp: { ret: 0 },
            totalCount: mockArticles.length,
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      expect(result.stopReason).toBe('reached_old_article')
      expect(result.totalFetched).toBeLessThan(50)
    })

    it('首次同步（无 lastArticleTime）应该获取所有文章', async () => {
      const mockArticles: MockArticle[] = Array.from({ length: 30 }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      const result = await simulateSyncLoop({
        lastArticleTime: null, // 首次同步
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          return {
            base_resp: { ret: 0 },
            totalCount: mockArticles.length,
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      expect(result.stopReason).toBe('all_articles_fetched')
      expect(result.totalFetched).toBe(30)
    })
  })

  describe('异常终止条件', () => {
    it('应该在 API 返回错误时终止', async () => {
      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async () => ({
          base_resp: { ret: 200003 }, // 账号失效
          totalCount: 0,
          articles: []
        }),
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      expect(result.stopReason).toBe('api_error_200003')
      expect(result.requestCount).toBe(1)
    })

    it('应该在频率控制错误时终止', async () => {
      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async () => ({
          base_resp: { ret: 200013 }, // 频率控制
          totalCount: 0,
          articles: []
        }),
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      expect(result.stopReason).toBe('api_error_200013')
    })

    it('应该在外部停止同步时终止', async () => {
      const mockArticles: MockArticle[] = Array.from({ length: 100 }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      let requestCount = 0
      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          return {
            base_resp: { ret: 0 },
            totalCount: mockArticles.length,
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => {
          requestCount++
          return requestCount < 3 // 第三次请求后返回 false
        },
        delay: async () => {}
      })

      expect(result.stopReason).toBe('syncing_stopped_externally')
    })
  })

  describe('边界情况', () => {
    it('应该正确处理空文章列表', async () => {
      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async () => ({
          base_resp: { ret: 0 },
          totalCount: 0,
          articles: []
        }),
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      // 空列表时，allArticles.length(0) >= totalCount(0) 先满足
      expect(result.stopReason).toBe('all_articles_fetched')
      expect(result.totalFetched).toBe(0)
    })

    it('应该正确处理恰好一页的文章', async () => {
      const mockArticles: MockArticle[] = Array.from({ length: PAGE_SIZE }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async () => ({
          base_resp: { ret: 0 },
          totalCount: PAGE_SIZE,
          articles: mockArticles
        }),
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      expect(result.totalFetched).toBe(PAGE_SIZE)
    })

    it('应该正确处理恰好达到上限的情况', async () => {
      const mockArticles: MockArticle[] = Array.from({ length: MAX_ARTICLES_PER_SYNC }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          return {
            base_resp: { ret: 0 },
            totalCount: 2000, // 比上限多
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      expect(result.stopReason).toBe('max_limit_reached')
      expect(result.totalFetched).toBe(MAX_ARTICLES_PER_SYNC)
    })
  })

  describe('请求次数统计', () => {
    it('应该正确统计请求次数', async () => {
      const mockArticles: MockArticle[] = Array.from({ length: 55 }, (_, i) => ({
        id: `article_${i}`,
        title: `文章 ${i}`,
        createTime: Date.now() - i * 1000
      }))

      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async (begin, count) => {
          const articles = mockArticles.slice(begin, begin + count)
          return {
            base_resp: { ret: 0 },
            totalCount: mockArticles.length,
            articles
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      // 55 篇文章，每页 20 篇，需要 3 次请求
      expect(result.requestCount).toBe(3)
    })

    it('应该确保不会无限请求', async () => {
      // 模拟一个总是返回同样 begin 的异常情况
      let callCount = 0
      const maxCalls = 100 // 安全限制

      // 这个测试验证即使 API 返回异常，也不会无限循环
      const result = await simulateSyncLoop({
        lastArticleTime: null,
        onFetch: async () => {
          callCount++
          if (callCount > maxCalls) {
            throw new Error('超过最大调用次数')
          }
          // 模拟异常：总是返回同样的文章
          return {
            base_resp: { ret: 0 },
            totalCount: 1000000, // 非常大的总数
            articles: Array.from({ length: PAGE_SIZE }, (_, i) => ({
              id: `article_${i}`,
              title: `文章 ${i}`,
              createTime: Date.now()
            }))
          }
        },
        onArticle: vi.fn(),
        checkSyncingStatus: async () => true,
        delay: async () => {}
      })

      // 即使 API 返回异常数据，也应该因达到上限而停止
      expect(result.stopReason).toBe('max_limit_reached')
      expect(result.totalFetched).toBe(MAX_ARTICLES_PER_SYNC)
      expect(callCount).toBe(MAX_ARTICLES_PER_SYNC / PAGE_SIZE) // 500 / 20 = 25 次
    })
  })
})

describe('同步循环参数验证', () => {
  it('应该验证 begin 参数正确递增', () => {
    const beginValues: number[] = []
    
    // 模拟 begin 参数跟踪
    const trackBegin = (begin: number) => {
      beginValues.push(begin)
      return begin + PAGE_SIZE
    }

    let currentBegin = 0
    for (let i = 0; i < 5; i++) {
      currentBegin = trackBegin(currentBegin)
    }

    expect(beginValues).toEqual([0, 20, 40, 60, 80])
  })

  it('应该验证 count 参数始终为 PAGE_SIZE', () => {
    const countValues: number[] = []
    
    const validateCount = (count: number) => {
      countValues.push(count)
      return count === PAGE_SIZE
    }

    for (let i = 0; i < 10; i++) {
      validateCount(PAGE_SIZE)
    }

    expect(countValues.every(c => c === PAGE_SIZE)).toBe(true)
  })
})

describe('时间戳比较逻辑', () => {
  it('应该正确比较文章时间戳', () => {
    const now = Date.now()
    const articles = [
      { id: '1', createTime: now - 1000 },
      { id: '2', createTime: now - 2000 },
      { id: '3', createTime: now - 3000 },
    ]
    const lastArticleTime = now - 2500 // 2.5秒前

    // now - 1s > now - 2.5s => true (文章1)
    // now - 2s > now - 2.5s => true (文章2)
    // now - 3s > now - 2.5s => false (文章3)
    const newArticles = articles.filter(a => a.createTime > lastArticleTime)
    expect(newArticles).toHaveLength(2)
    expect(newArticles.map(a => a.id)).toEqual(['1', '2'])
  })

  it('应该正确处理相等的文章时间戳', () => {
    const timestamp = Date.now()
    const articles = [
      { id: '1', createTime: timestamp },
      { id: '2', createTime: timestamp - 1000 },
    ]
    const lastArticleTime = timestamp

    // 时间相等时应该排除（使用 <= 判断）
    const newArticles = articles.filter(a => a.createTime > lastArticleTime)
    expect(newArticles).toHaveLength(0)
  })
})

describe('基于 appmsgid 的跳过逻辑', () => {
  it('应该跳过已存在的文章', () => {
    const existingAppmsgIds = new Set(['msg1', 'msg2', 'msg3'])
    const fetchedArticles = [
      { appmsgid: 'msg1', title: '文章1' },  // 已存在
      { appmsgid: 'msg2', title: '文章2' },  // 已存在
      { appmsgid: 'msg4', title: '文章4' },  // 新文章
      { appmsgid: 'msg5', title: '文章5' },  // 新文章
    ]

    const newArticles = fetchedArticles.filter(a => !existingAppmsgIds.has(a.appmsgid))
    expect(newArticles).toHaveLength(2)
    expect(newArticles.map(a => a.appmsgid)).toEqual(['msg4', 'msg5'])
  })

  it('应该正确计算同步起始位置', () => {
    const OVERLAP = 20
    const testCases = [
      { syncedCount: 0, expectedBegin: 0 },
      { syncedCount: 100, expectedBegin: 80 },  // 100 - 20 = 80
      { syncedCount: 10, expectedBegin: 0 },    // max(0, 10-20) = 0
      { syncedCount: 500, expectedBegin: 480 }, // 500 - 20 = 480
    ]

    testCases.forEach(({ syncedCount, expectedBegin }) => {
      const begin = Math.max(0, syncedCount - OVERLAP)
      expect(begin).toBe(expectedBegin)
    })
  })

  it('应该正确处理全部已存在的情况', () => {
    const existingAppmsgIds = new Set(['msg1', 'msg2', 'msg3'])
    const fetchedArticles = [
      { appmsgid: 'msg1', title: '文章1' },
      { appmsgid: 'msg2', title: '文章2' },
      { appmsgid: 'msg3', title: '文章3' },
    ]

    const newArticles = fetchedArticles.filter(a => !existingAppmsgIds.has(a.appmsgid))
    expect(newArticles).toHaveLength(0)
  })

  it('应该正确处理全部是新文章的情况', () => {
    const existingAppmsgIds = new Set(['msg1', 'msg2'])
    const fetchedArticles = [
      { appmsgid: 'msg3', title: '文章3' },
      { appmsgid: 'msg4', title: '文章4' },
    ]

    const newArticles = fetchedArticles.filter(a => !existingAppmsgIds.has(a.appmsgid))
    expect(newArticles).toHaveLength(2)
  })
})
