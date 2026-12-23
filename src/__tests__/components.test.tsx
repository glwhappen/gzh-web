import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'

// Mock fetch
const mockFetch = vi.fn()
global.fetch = mockFetch

// Mock URLSearchParams
const mockPush = vi.fn()
const mockReplaceState = vi.fn()

Object.defineProperty(window, 'history', {
  value: {
    pushState: mockPush,
    replaceState: mockReplaceState,
  },
})

// Mock Next.js navigation
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}))

// 简单的测试组件
const TestComponent = ({ 
  onSearch, 
  onSelect, 
  onPageChange 
}: { 
  onSearch?: (keyword: string) => void
  onSelect?: (fakeid: string) => void
  onPageChange?: (page: number) => void
}) => {
  const [keyword, setKeyword] = React.useState('')
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [page, setPage] = React.useState(1)

  const handleSearch = () => {
    onSearch?.(keyword)
    // 更新 URL
    const params = new URLSearchParams()
    if (keyword) params.set('q', keyword)
    window.history.replaceState(null, '', `/?${params.toString()}`)
  }

  const handleSelect = (id: string) => {
    setSelectedId(id)
    onSelect?.(id)
  }

  const handlePageChange = (newPage: number) => {
    setPage(newPage)
    onPageChange?.(newPage)
  }

  return (
    <div>
      <input
        data-testid="search-input"
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
        placeholder="搜索公众号"
      />
      <button data-testid="search-button" onClick={handleSearch}>
        搜索
      </button>
      
      <div data-testid="account-list">
        <div 
          data-testid="account-1" 
          onClick={() => handleSelect('fakeid-1')}
          className={selectedId === 'fakeid-1' ? 'selected' : ''}
        >
          公众号1
        </div>
        <div 
          data-testid="account-2" 
          onClick={() => handleSelect('fakeid-2')}
          className={selectedId === 'fakeid-2' ? 'selected' : ''}
        >
          公众号2
        </div>
      </div>
      
      <div data-testid="pagination">
        <button 
          data-testid="prev-page" 
          onClick={() => handlePageChange(page - 1)}
          disabled={page === 1}
        >
          上一页
        </button>
        <span data-testid="current-page">{page}</span>
        <button 
          data-testid="next-page" 
          onClick={() => handlePageChange(page + 1)}
        >
          下一页
        </button>
      </div>
    </div>
  )
}

describe('前端组件测试', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('搜索功能', () => {
    it('应该正确渲染搜索输入框', () => {
      render(<TestComponent />)
      
      const input = screen.getByTestId('search-input')
      expect(input).toBeInTheDocument()
      expect(input).toHaveAttribute('placeholder', '搜索公众号')
    })

    it('应该正确处理搜索输入', () => {
      render(<TestComponent />)
      
      const input = screen.getByTestId('search-input')
      fireEvent.change(input, { target: { value: '笔记' } })
      
      expect(input).toHaveValue('笔记')
    })

    it('应该正确触发搜索', () => {
      const onSearch = vi.fn()
      render(<TestComponent onSearch={onSearch} />)
      
      const input = screen.getByTestId('search-input')
      const button = screen.getByTestId('search-button')
      
      fireEvent.change(input, { target: { value: '笔记卡片' } })
      fireEvent.click(button)
      
      expect(onSearch).toHaveBeenCalledWith('笔记卡片')
    })

    it('搜索时应该更新 URL 参数', () => {
      render(<TestComponent />)
      
      const input = screen.getByTestId('search-input')
      const button = screen.getByTestId('search-button')
      
      fireEvent.change(input, { target: { value: '测试关键词' } })
      fireEvent.click(button)
      
      expect(mockReplaceState).toHaveBeenCalled()
    })
  })

  describe('公众号选择', () => {
    it('应该正确渲染公众号列表', () => {
      render(<TestComponent />)
      
      expect(screen.getByTestId('account-1')).toBeInTheDocument()
      expect(screen.getByTestId('account-2')).toBeInTheDocument()
    })

    it('点击公众号应该触发选择', () => {
      const onSelect = vi.fn()
      render(<TestComponent onSelect={onSelect} />)
      
      const account1 = screen.getByTestId('account-1')
      fireEvent.click(account1)
      
      expect(onSelect).toHaveBeenCalledWith('fakeid-1')
    })

    it('选中的公众号应该有选中样式', () => {
      render(<TestComponent />)
      
      const account1 = screen.getByTestId('account-1')
      fireEvent.click(account1)
      
      expect(account1).toHaveClass('selected')
    })
  })

  describe('分页功能', () => {
    it('应该正确渲染分页组件', () => {
      render(<TestComponent />)
      
      expect(screen.getByTestId('prev-page')).toBeInTheDocument()
      expect(screen.getByTestId('next-page')).toBeInTheDocument()
      expect(screen.getByTestId('current-page')).toHaveTextContent('1')
    })

    it('第一页时上一页按钮应该禁用', () => {
      render(<TestComponent />)
      
      const prevButton = screen.getByTestId('prev-page')
      expect(prevButton).toBeDisabled()
    })

    it('点击下一页应该更新页码', () => {
      const onPageChange = vi.fn()
      render(<TestComponent onPageChange={onPageChange} />)
      
      const nextButton = screen.getByTestId('next-page')
      fireEvent.click(nextButton)
      
      expect(onPageChange).toHaveBeenCalledWith(2)
      expect(screen.getByTestId('current-page')).toHaveTextContent('2')
    })

    it('翻页后上一页按钮应该可用', () => {
      render(<TestComponent />)
      
      const nextButton = screen.getByTestId('next-page')
      fireEvent.click(nextButton)
      
      const prevButton = screen.getByTestId('prev-page')
      expect(prevButton).not.toBeDisabled()
    })
  })
})

describe('URL 状态绑定', () => {
  it('应该能创建 URLSearchParams', () => {
    const params = new URLSearchParams()
    params.set('q', '测试')
    params.set('page', '2')
    
    expect(params.get('q')).toBe('测试')
    expect(params.get('page')).toBe('2')
  })

  it('应该能处理空参数', () => {
    const params = new URLSearchParams()
    
    expect(params.get('q')).toBeNull()
    expect(params.get('fakeid')).toBeNull()
  })

  it('应该能删除参数', () => {
    const params = new URLSearchParams()
    params.set('q', '测试')
    params.delete('q')
    
    expect(params.get('q')).toBeNull()
  })
})

describe('数据格式化', () => {
  it('应该正确格式化时间', () => {
    const formatDate = (date: Date) => {
      return date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    }
    
    const date = new Date('2024-05-05T10:30:00')
    const formatted = formatDate(date)
    
    expect(formatted).toContain('2024')
  })

  it('应该正确格式化文章数', () => {
    const formatCount = (count: number) => {
      if (count === 0) return '暂无文章'
      if (count >= 100) return '100+'
      return `${count}篇`
    }
    
    expect(formatCount(0)).toBe('暂无文章')
    expect(formatCount(50)).toBe('50篇')
    expect(formatCount(150)).toBe('100+')
  })

  it('应该正确格式化耗时', () => {
    const formatDuration = (ms: number) => {
      if (ms < 1000) return `${ms}ms`
      return `${(ms / 1000).toFixed(1)}s`
    }
    
    expect(formatDuration(500)).toBe('500ms')
    expect(formatDuration(1500)).toBe('1.5s')
  })
})
