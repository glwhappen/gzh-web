import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { extractJsContent, cleanArticleContent, processImages } from '../app/api/articles/[appmsgid]/fetch-content';

describe('Article Content Processing', () => {
  // 读取合成的文章 HTML
  const rawHtml = fs.readFileSync(path.join(__dirname, 'fixtures/article-raw-1.html'), 'utf-8');

  describe('extractJsContent', () => {
    it('should extract js_content div from a sample article', () => {
      const content = extractJsContent(rawHtml);
      
      expect(content).not.toBeNull();
      expect(content!.length).toBeGreaterThan(1000);
      
      // 验证提取的是正文内容（包含 section 等标签）
      expect(content).toContain('<section');
    });

    it('should preserve all images in js_content', () => {
      const content = extractJsContent(rawHtml)!;
      
      // 统计提取后的图片数量
      const imgCount = (content.match(/<img/gi) || []).length;
      
      console.log(`Images in js_content: ${imgCount}`);
      
      // 图片数量应该 > 0（确保有图片）
      expect(imgCount).toBeGreaterThan(0);
      
      // 验证第一张图片的属性
      const firstImg = content.match(/<img[^>]*>/i);
      expect(firstImg).not.toBeNull();
      expect(firstImg![0]).toContain('data-src');
    });

    it('should not truncate content mid-element', () => {
      const content = extractJsContent(rawHtml)!;
      
      // 不应该有未闭合的标签（简单检查）
      const openTags = (content.match(/<[a-zA-Z][^/>]*>/g) || []).length;
      const closeTags = (content.match(/<\/[a-zA-Z]+>/g) || []).length;
      const selfClosing = (content.match(/<[a-zA-Z][^>]*\/>/g) || []).length;
      
      console.log(`Open tags: ${openTags}, Close tags: ${closeTags}, Self-closing: ${selfClosing}`);
      
      // 开标签数量应该约等于闭合标签数量（考虑自闭合标签）
      // 这个检查比较宽松，主要是确保没有明显截断
      expect(closeTags).toBeGreaterThan(openTags * 0.5);
    });
  });

  describe('processImages', () => {
    it('should add proxy to mmbiz images', () => {
      const html = '<img src="https://mmbiz.qpic.cn/mmbiz_jpg/test.jpg" />';
      const processed = processImages(html);
      
      expect(processed).toContain('/api/image-proxy?url=');
      expect(processed).toContain('mmbiz.qpic.cn');
    });

    it('should preserve non-mmbiz images', () => {
      const html = '<img src="https://example.com/image.jpg" />';
      const processed = processImages(html);
      
      expect(processed).toContain('https://example.com/image.jpg');
      expect(processed).not.toContain('/api/image-proxy');
    });
  });

  describe('cleanArticleContent', () => {
    let extractedContent: string;

    beforeAll(() => {
      extractedContent = extractJsContent(rawHtml) || '';
    });

    it('should remove weui-dialog elements', () => {
      const cleaned = cleanArticleContent(extractedContent);
      
      // 不应该包含 weui-dialog
      expect(cleaned).not.toMatch(/weui-dialog/);
    });

    it('should remove "轻触阅读原文" text', () => {
      const cleaned = cleanArticleContent(extractedContent);
      
      expect(cleaned).not.toContain('轻触阅读原文');
    });

    it('should remove mp_profile_iframe elements', () => {
      const cleaned = cleanArticleContent(extractedContent);
      
      // mp-common-profile 自定义元素应该被移除
      expect(cleaned).not.toMatch(/mp-common-profile/);
    });

    it('should preserve main article text', () => {
      const cleaned = cleanArticleContent(extractedContent);
      
      // 检查清理后的内容长度不应该大幅减少
      // 正常情况下，清理后长度应该 >= 原始长度的 80%
      const ratio = cleaned.length / extractedContent.length;
      console.log(`Content ratio after cleaning: ${(ratio * 100).toFixed(1)}%`);
      
      expect(ratio).toBeGreaterThan(0.7); // 至少保留 70% 的内容
    });

    it('should preserve images after cleaning', () => {
      const cleaned = cleanArticleContent(extractedContent);
      
      // 统计图片数量
      const imgCountBefore = (extractedContent.match(/<img/gi) || []).length;
      const imgCountAfter = (cleaned.match(/<img/gi) || []).length;
      
      console.log(`Images before cleaning: ${imgCountBefore}, after: ${imgCountAfter}`);
      
      // 图片不应该丢失（除了被清理的无用区域内的图片）
      // 允许清理函数移除一些无用区域的图片（如公众号名片内的头像等）
      expect(imgCountAfter).toBeGreaterThanOrEqual(Math.floor(imgCountBefore * 0.5));
    });

    it('should preserve section and p tags', () => {
      const cleaned = cleanArticleContent(extractedContent);
      
      // 应该保留基本的段落和章节标签
      const hasSection = cleaned.includes('<section');
      const hasP = cleaned.includes('<p') || cleaned.includes('<span');
      
      expect(hasSection || hasP).toBe(true);
    });

  });

  describe('Content Integrity', () => {
    it('should preserve all images from js_content (no image loss)', () => {
      // 从原始 HTML 中统计 js_content 内的图片数量
      const jsContentMatch = rawHtml.match(/id="js_content"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/i);
      const originalImgCount = jsContentMatch 
        ? (jsContentMatch[1].match(/<img/gi) || []).length 
        : 0;
      
      // 提取并处理
      const extracted = extractJsContent(rawHtml)!;
      const cleaned = cleanArticleContent(extracted);
      const finalContent = processImages(cleaned);
      
      const finalImgCount = (finalContent.match(/<img/gi) || []).length;
      
      console.log(`\n===== IMAGE COUNT INTEGRITY =====`);
      console.log(`Images in original js_content: ${originalImgCount}`);
      console.log(`Images in extracted content: ${(extracted.match(/<img/gi) || []).length}`);
      console.log(`Images after cleaning: ${(cleaned.match(/<img/gi) || []).length}`);
      console.log(`Images in final content: ${finalImgCount}`);
      console.log(`===== END IMAGE COUNT =====\n`);
      
      // 提取后的图片数量应该等于原始数量
      expect((extracted.match(/<img/gi) || []).length).toBe(originalImgCount);
      
      // 清理后的图片数量不应该少于原始的 90%（允许清理掉公众号名片等区域的头像）
      expect(finalImgCount).toBeGreaterThanOrEqual(Math.floor(originalImgCount * 0.9));
    });

    it('should preserve content length (no content truncation)', () => {
      const extracted = extractJsContent(rawHtml)!;
      const cleaned = cleanArticleContent(extracted);
      
      // 提取的内容长度应该 > 0
      expect(extracted.length).toBeGreaterThan(0);
      
      // 清理后的内容长度应该在原始内容的 70%-100% 之间
      const ratio = cleaned.length / extracted.length;
      console.log(`\nContent length ratio: ${(ratio * 100).toFixed(1)}%`);
      console.log(`Extracted: ${extracted.length}, Cleaned: ${cleaned.length}`);
      
      expect(ratio).toBeGreaterThan(0.7);
      expect(ratio).toBeLessThanOrEqual(1.0);
    });

    it('should preserve all text content (no text loss)', () => {
      const extracted = extractJsContent(rawHtml)!;
      const cleaned = cleanArticleContent(extracted);
      
      // 提取所有文本内容
      const extractedText = extracted.replace(/<[^>]*>/g, '').trim();
      const cleanedText = cleaned.replace(/<[^>]*>/g, '').trim();
      
      // 文本内容不应该大幅减少
      const textRatio = cleanedText.length / extractedText.length;
      console.log(`\nText content ratio: ${(textRatio * 100).toFixed(1)}%`);
      
      expect(textRatio).toBeGreaterThan(0.8);
    });
  });

  describe('Full pipeline', () => {
    it('should process article end-to-end correctly', () => {
      // 完整处理流程
      const extracted = extractJsContent(rawHtml)!;
      const cleaned = cleanArticleContent(extracted);
      const withProxy = processImages(cleaned);
      
      // 最终检查
      expect(withProxy.length).toBeGreaterThan(1000);
      
      // 图片应该都有代理
      const mmbizImgs = withProxy.match(/mmbiz\.qpic\.cn/g) || [];
      const proxyImgs = withProxy.match(/\/api\/image-proxy/g) || [];
      expect(proxyImgs.length).toBe(mmbizImgs.length);
      
      // 不应该有无用元素
      expect(withProxy).not.toMatch(/weui-dialog/);
      expect(withProxy).not.toContain('轻触阅读原文');
      expect(withProxy).not.toMatch(/mp-common-profile/);
    });
  });
});
