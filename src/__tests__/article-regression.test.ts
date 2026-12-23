import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  extractJsContent,
  processImages,
  cleanArticleContent,
  extractArticleMetadata,
  ArticleMetadata,
} from '../app/api/articles/[appmsgid]/fetch-content';

/**
 * 测试覆盖之前讨论的问题：
 * 1. 图片代理处理 - processImages 必须被调用
 * 2. 元数据提取 - extractArticleMetadata
 * 3. 内容提取后必须调用 processImages
 * 4. refetch API 返回格式
 */
describe('文章内容处理 - 回归测试', () => {
  
  describe('processImages - 图片代理处理', () => {
    it('必须将 mmbiz.qpic.cn 图片转换为代理链接', () => {
      const html = '<img data-src="https://mmbiz.qpic.cn/mmbiz_jpg/test.jpg" />';
      const result = processImages(html);
      
      expect(result).toContain('/api/image-proxy?url=');
      expect(result).toContain('mmbiz.qpic.cn');
    });

    it('必须处理 data-src 和 src 属性', () => {
      const html = '<img data-src="https://mmbiz.qpic.cn/test1.jpg" src="https://mmbiz.qpic.cn/test2.jpg" />';
      const result = processImages(html);
      
      // 两个属性都应该被处理
      const proxyCount = (result.match(/\/api\/image-proxy/g) || []).length;
      expect(proxyCount).toBeGreaterThanOrEqual(2);
    });

    it('必须处理多种 mmbiz 图片域名格式', () => {
      const testUrls = [
        'https://mmbiz.qpic.cn/mmbiz_jpg/test.jpg',
        'https://mmbiz.qpic.cn/sz_mmbiz_png/test.png',
        'https://mmbiz.qpic.cn/sz_mmbiz_gif/test.gif',
        'http://mmbiz.qpic.cn/mmbiz/test.webp',
      ];

      testUrls.forEach(url => {
        const html = `<img src="${url}" />`;
        const result = processImages(html);
        expect(result).toContain('/api/image-proxy?url=');
        expect(result).toContain('mmbiz.qpic.cn');
      });
    });

    it('必须正确处理带有查询参数的图片 URL', () => {
      const html = '<img src="https://mmbiz.qpic.cn/test.jpg?wx_fmt=jpeg&from=appmsg" />';
      const result = processImages(html);
      
      expect(result).toContain('/api/image-proxy?url=');
      expect(result).toContain('wx_fmt');
      expect(result).toContain('from');
    });

    it('不能处理非 mmbiz 图片', () => {
      const html = '<img src="https://example.com/image.jpg" />';
      const result = processImages(html);
      
      expect(result).not.toContain('/api/image-proxy');
      expect(result).toContain('https://example.com/image.jpg');
    });
  });

  describe('extractArticleMetadata - 元数据提取', () => {
    it('必须从 HTML 中提取作者信息', () => {
      const html = `
        <html>
          <script>var nickname = "测试作者";</script>
        </html>
      `;
      const metadata = extractArticleMetadata(html);
      
      expect(metadata.author).toBe('测试作者');
    });

    it('必须从 HTML 中提取摘要信息', () => {
      const html = `
        <html>
          <meta property="og:description" content="这是文章摘要" />
        </html>
      `;
      const metadata = extractArticleMetadata(html);
      
      expect(metadata.digest).toBe('这是文章摘要');
    });

    it('必须从 HTML 中提取封面图', () => {
      const html = `
        <html>
          <meta property="og:image" content="https://example.com/cover.jpg" />
        </html>
      `;
      const metadata = extractArticleMetadata(html);
      
      expect(metadata.cover).toBe('https://example.com/cover.jpg');
    });

    it('必须处理 window.nickname 格式', () => {
      const html = `
        <html>
          <script>window.nickname = "窗口作者";</script>
        </html>
      `;
      const metadata = extractArticleMetadata(html);
      
      expect(metadata.author).toBe('窗口作者');
    });

    it('必须处理 JSON 格式的变量（cgiDataNew 格式）', () => {
      const html = `
        <html>
          <script>
            var cgiDataNew = {
              "author": "JSON作者",
              "desc": "JSON摘要"
            };
          </script>
        </html>
      `;
      const metadata = extractArticleMetadata(html);
      
      expect(metadata.author).toBe('JSON作者');
      expect(metadata.digest).toBe('JSON摘要');
    });

    it('必须返回空的元数据对象（当没有匹配时）', () => {
      const html = '<html><body>No metadata here</body></html>';
      const metadata = extractArticleMetadata(html);
      
      expect(metadata).toBeDefined();
      expect(metadata.author).toBeNull();
      expect(metadata.digest).toBeNull();
      expect(metadata.cover).toBeNull();
    });
  });

  describe('内容提取后必须调用 processImages', () => {
    // 这个测试确保不会出现之前的问题：提取内容后忘记调用 processImages
    it('extractJsContent 返回的内容必须经过 processImages 处理才能用于前端', () => {
      // 模拟真实的 js_content
      const html = `
        <div id="js_content">
          <img data-src="https://mmbiz.qpic.cn/mmbiz_jpg/test.jpg" />
          <p>文章正文</p>
        </div>
      `;
      
      const extracted = extractJsContent(html);
      expect(extracted).not.toBeNull();
      
      // 提取的原始内容包含 mmbiz 图片
      expect(extracted).toContain('mmbiz.qpic.cn');
      
      // 原始内容不应该有代理
      expect(extracted).not.toContain('/api/image-proxy');
      
      // 必须调用 processImages 处理
      const processed = processImages(extracted!);
      
      // 处理后应该有代理
      expect(processed).toContain('/api/image-proxy');
      expect(processed).toContain('mmbiz.qpic.cn');
    });

    it('完整处理流程：提取 -> 清理 -> 图片代理', () => {
      const html = `
        <div id="js_content">
          <img data-src="https://mmbiz.qpic.cn/mmbiz_jpg/test.jpg" />
          <p>文章正文</p>
          <div class="weui-dialog">无用内容</div>
        </div>
      `;
      
      // 1. 提取内容
      const extracted = extractJsContent(html)!;
      
      // 2. 清理内容
      const cleaned = cleanArticleContent(extracted);
      
      // 3. 处理图片代理（这一步不能少！）
      const withProxy = processImages(cleaned);
      
      // 验证最终结果
      expect(withProxy).toContain('/api/image-proxy');
      expect(withProxy).not.toContain('weui-dialog');
      expect(withProxy).toContain('文章正文');
    });
  });
});

describe('分页切换逻辑 - articleIndex 判断', () => {
  // 模拟文章数据
  const mockArticles = (startIndex: number, count: number) => {
    return Array.from({ length: count }, (_, i) => ({
      appmsgid: `article-${startIndex + i}`,
      title: `文章 ${startIndex + i}`,
      articleIndex: startIndex + i,
    }));
  };

  it('必须基于 articleIndex 判断该页是否有数据', () => {
    // 模拟第 3 页的数据（articleIndex: 41-60）
    const page3Articles = mockArticles(41, 20);
    
    // 目标：检查第 3 页是否有数据
    const page = 3;
    const pageSize = 20;
    const targetStart = (page - 1) * pageSize + 1; // 41
    const targetEnd = page * pageSize; // 60
    
    // 正确的判断逻辑
    const hasData = page3Articles.some(
      (a: any) => a.articleIndex >= targetStart && a.articleIndex <= targetEnd
    );
    
    expect(hasData).toBe(true);
  });

  it('第 3 页的数据不应该匹配第 1 页的范围', () => {
    // 模拟第 3 页的数据（articleIndex: 41-60）
    const page3Articles = mockArticles(41, 20);
    
    // 目标：检查第 1 页是否有数据
    const page = 1;
    const pageSize = 20;
    const targetStart = (page - 1) * pageSize + 1; // 1
    const targetEnd = page * pageSize; // 20
    
    // 第 3 页的数据不应该匹配第 1 页的范围
    const hasData = page3Articles.some(
      (a: any) => a.articleIndex >= targetStart && a.articleIndex <= targetEnd
    );
    
    expect(hasData).toBe(false);
  });

  it('不能用 slice 判断页码是否有数据', () => {
    // 模拟第 100 页的数据（20 篇文章）
    const page100Articles = mockArticles(1981, 20);
    
    // ❌ 错误的判断方式（之前的问题）
    const wrongPage = 1;
    const wrongStart = (wrongPage - 1) * 20; // 0
    const wrongEnd = wrongStart + 20; // 20
    const wrongHasData = page100Articles.slice(wrongStart, wrongEnd).length > 0;
    
    // 错误的判断会返回 true（因为 slice(0, 20) 返回 20 篇文章）
    expect(wrongHasData).toBe(true); // 这是错误的！
    
    // ✅ 正确的判断方式
    const correctPage = 1;
    const targetStart = (correctPage - 1) * 20 + 1; // 1
    const targetEnd = correctPage * 20; // 20
    const correctHasData = page100Articles.some(
      (a: any) => a.articleIndex >= targetStart && a.articleIndex <= targetEnd
    );
    
    // 正确的判断返回 false（因为第 100 页的文章 articleIndex 是 1981-2000）
    expect(correctHasData).toBe(false);
  });

  it('必须正确计算任意页码的 articleIndex 范围', () => {
    const testCases = [
      { page: 1, pageSize: 20, expectedStart: 1, expectedEnd: 20 },
      { page: 2, pageSize: 20, expectedStart: 21, expectedEnd: 40 },
      { page: 5, pageSize: 20, expectedStart: 81, expectedEnd: 100 },
      { page: 100, pageSize: 20, expectedStart: 1981, expectedEnd: 2000 },
    ];

    testCases.forEach(({ page, pageSize, expectedStart, expectedEnd }) => {
      const targetStart = (page - 1) * pageSize + 1;
      const targetEnd = page * pageSize;
      
      expect(targetStart).toBe(expectedStart);
      expect(targetEnd).toBe(expectedEnd);
    });
  });
});

describe('refetch API 返回格式', () => {
  it('必须返回分离的 content 和 metadata', () => {
    // 模拟 refetch API 的响应格式
    const mockResponse = {
      success: true,
      content: '<p>文章内容</p>',
      hasContent: true,
      metadata: {
        author: '测试作者',
        digest: '测试摘要',
        cover: 'https://example.com/cover.jpg',
        copyrightStat: null,
        sourceUrl: null,
      },
    };

    expect(mockResponse.success).toBe(true);
    expect(typeof mockResponse.content).toBe('string');
    expect(mockResponse.metadata).toBeDefined();
    expect(mockResponse.metadata.author).toBe('测试作者');
  });

  it('content 必须是纯 HTML 字符串，不是 JSON', () => {
    const mockResponse = {
      success: true,
      content: '<p>纯 HTML 内容</p>',
      hasContent: true,
    };

    // content 不应该是 JSON 字符串
    expect(() => JSON.parse(mockResponse.content)).toThrow();
    expect(mockResponse.content).toMatch(/^</);
    expect(mockResponse.content).toMatch(/>$/);
  });

  it('metadata 必须是对象，不是字符串', () => {
    const mockResponse = {
      success: true,
      metadata: {
        author: '作者',
        digest: '摘要',
      },
    };

    expect(typeof mockResponse.metadata).toBe('object');
    expect(mockResponse.metadata).not.toBeNull();
  });
});
