import { supabase } from '@/storage/database/supabase-client';
import { fetchArticleContent, AntiCrawlError, ArticleDeletedError } from '@/app/api/articles/[appmsgid]/fetch-content';

export class AutoEnrichService {
  private static MAX_ARTICLES_TO_FETCH = 5; // 最多拉取5篇文章内容
  private static MAX_KEYWORDS_TO_SEARCH = 3; // 最多搜索3个关键字
  private static REQUEST_DELAY = 10000; // 请求延迟10秒

  private static sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  static async fetchArticlesWithoutContent(): Promise<void> {
    console.log('[AutoEnrich] 开始查找今天无内容的文章...');
    
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      const { data: articles, error } = await supabase
        .from('articles')
        .select('id, appmsgid, title, link, fakeid')
        .is('content', null)
        .gte('create_time', today.toISOString())
        .order('create_time', { ascending: false })
        .limit(this.MAX_ARTICLES_TO_FETCH);

      if (error) {
        console.error('[AutoEnrich] 查询文章失败:', error);
        return;
      }

      if (!articles || articles.length === 0) {
        console.log('[AutoEnrich] 没有找到今天无内容的文章');
        return;
      }

      console.log(`[AutoEnrich] 找到 ${articles.length} 篇无内容的文章，开始拉取...`);

      let successCount = 0;
      let failCount = 0;

      for (const article of articles) {
        try {
          console.log(`[AutoEnrich] 拉取文章内容: ${article.title}`);
          
          const result = await fetchArticleContent(article.link, 0, true);
          
          if (result.content) {
            const { error: updateError } = await supabase
              .from('articles')
              .update({
                content: result.content,
                author_name: result.metadata.author,
                digest: result.metadata.digest,
                cover: result.metadata.cover,
                copyright_stat: result.metadata.copyrightStat,
                source_url: result.metadata.sourceUrl,
                content_fetched_at: new Date().toISOString(),
              })
              .eq('appmsgid', article.appmsgid);

            if (updateError) {
              failCount++;
              console.error(`[AutoEnrich] 更新文章失败: ${article.title}`, updateError);
            } else {
              successCount++;
              console.log(`[AutoEnrich] 文章内容拉取成功: ${article.title}`);
            }
          } else {
            failCount++;
            console.log(`[AutoEnrich] 文章内容拉取失败: ${article.title} - 内容为空`);
          }

          await this.sleep(this.REQUEST_DELAY);
        } catch (error) {
          failCount++;
          if (error instanceof AntiCrawlError) {
            console.error(`[AutoEnrich] 文章内容拉取失败（反爬）: ${article.title}`);
          } else if (error instanceof ArticleDeletedError) {
            console.error(`[AutoEnrich] 文章内容拉取失败（已删除）: ${article.title}`);
          } else {
            console.error(`[AutoEnrich] 拉取文章内容异常: ${article.title}`, error);
          }
        }
      }

      console.log(`[AutoEnrich] 文章内容拉取完成: 成功 ${successCount} 篇，失败 ${failCount} 篇`);
    } catch (error) {
      console.error('[AutoEnrich] 拉取文章内容失败:', error);
    }
  }

  static async extractKeywordsFromRecentArticles(): Promise<string[]> {
    console.log('[AutoEnrich] 开始从最新文章中提取关键字...');
    
    try {
      const { data: articles, error } = await supabase
        .from('articles')
        .select('title')
        .order('create_time', { ascending: false })
        .limit(10);

      if (error || !articles || articles.length === 0) {
        console.log('[AutoEnrich] 没有找到文章');
        return [];
      }

      const titles = articles.map(a => a.title).join(' ');
      
      const keywords = this.extractKeywords(titles);
      
      console.log(`[AutoEnrich] 提取到 ${keywords.length} 个关键字:`, keywords.slice(0, this.MAX_KEYWORDS_TO_SEARCH));
      
      return keywords.slice(0, this.MAX_KEYWORDS_TO_SEARCH);
    } catch (error) {
      console.error('[AutoEnrich] 提取关键字失败:', error);
      return [];
    }
  }

  private static extractKeywords(text: string): string[] {
    const stopWords = new Set([
      '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好', '自己', '这',
      '什么', '他', '她', '它', '们', '这个', '那个', '这些', '那些', '这里', '那里',
      '如何', '怎么', '为什么', '哪', '哪里', '何时', '多少', '几',
      '可以', '能', '应该', '必须', '需要', '想要', '希望',
      '已经', '正在', '将要', '曾经', '一直',
      '非常', '特别', '相当', '比较', '更', '最',
      '但是', '然而', '不过', '虽然', '尽管',
      '因为', '所以', '因此', '于是',
      '如果', '假如', '只要', '除非',
      '或者', '还是', '以及', '并且', '而且',
      '等等', '之类', '其他', '另外',
      '今天', '昨天', '明天', '后天', '前天',
      '今年', '去年', '明年',
      '这个月', '上个月', '下个月',
      '星期', '周', '日', '月', '年',
    ]);

    const words = text.split(/[\s,，。！？、；：""''（）【】《》\-\—\…\·]+/);
    
    const wordCount: Record<string, number> = {};
    
    for (const word of words) {
      if (word.length >= 2 && !stopWords.has(word)) {
        wordCount[word] = (wordCount[word] || 0) + 1;
      }
    }

    const sorted = Object.entries(wordCount)
      .sort((a, b) => b[1] - a[1])
      .map(([word]) => word);

    return sorted;
  }

  static async searchAndAddAccounts(keywords: string[]): Promise<void> {
    if (keywords.length === 0) {
      console.log('[AutoEnrich] 没有关键字需要搜索');
      return;
    }

    console.log(`[AutoEnrich] 开始搜索公众号，关键字: ${keywords.join(', ')}`);

    let addedCount = 0;

    for (const keyword of keywords) {
      try {
        console.log(`[AutoEnrich] 搜索关键字: ${keyword}`);
        
        const { data: defaultAccount } = await supabase
          .from('accounts')
          .select('*')
          .eq('is_default', true)
          .eq('is_valid', true)
          .single();

        if (!defaultAccount) {
          console.log(`[AutoEnrich] 没有可用的微信账号，跳过搜索`);
          continue;
        }

        const searchUrl = new URL('https://mp.weixin.qq.com/cgi-bin/searchbiz');
        searchUrl.searchParams.set('action', 'search_biz');
        searchUrl.searchParams.set('begin', '0');
        searchUrl.searchParams.set('count', '10');
        searchUrl.searchParams.set('query', keyword);
        searchUrl.searchParams.set('token', defaultAccount.token);
        searchUrl.searchParams.set('fingerprint', defaultAccount.fingerprint || '');
        searchUrl.searchParams.set('lang', 'zh_CN');
        searchUrl.searchParams.set('f', 'json');
        searchUrl.searchParams.set('ajax', '1');

        const response = await fetch(searchUrl.toString(), {
          method: 'GET',
          headers: {
            'Cookie': defaultAccount.cookie,
            'Referer': `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&createType=0&token=${defaultAccount.token}&lang=zh_CN`,
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
            'X-Requested-With': 'XMLHttpRequest',
          },
        });

        const result = await response.json();
        
        if (result.base_resp?.ret !== 0) {
          console.log(`[AutoEnrich] 搜索关键字 "${keyword}" 失败: ${result.base_resp?.err_msg || '未知错误'}`);
          continue;
        }

        const accounts = result.list || [];
        
        if (accounts.length > 0) {
          console.log(`[AutoEnrich] 关键字 "${keyword}" 找到 ${accounts.length} 个公众号`);
          
          for (const account of accounts) {
            await supabase
              .from('official_accounts')
              .upsert({
                fakeid: account.fakeid,
                nickname: account.nickname,
                alias: account.alias,
                round_head_img: account.round_head_img,
                service_type: account.service_type,
                signature: account.signature,
                verify_status: account.verify_status,
                account_id: defaultAccount.id,
              }, { onConflict: 'fakeid' });
          }
          
          addedCount += accounts.length;
        } else {
          console.log(`[AutoEnrich] 关键字 "${keyword}" 未找到公众号`);
        }

        await this.sleep(this.REQUEST_DELAY);
      } catch (error) {
        console.error(`[AutoEnrich] 搜索关键字 "${keyword}" 异常:`, error);
      }
    }

    console.log(`[AutoEnrich] 公众号搜索完成，共找到 ${addedCount} 个公众号`);
  }

  static async runAutoEnrich(): Promise<void> {
    console.log('[AutoEnrich] 开始自动扩充流程...');
    const startTime = Date.now();

    try {
      await this.fetchArticlesWithoutContent();
      
      await this.sleep(5000);
      
      const keywords = await this.extractKeywordsFromRecentArticles();
      
      await this.searchAndAddAccounts(keywords);

      const duration = Math.round((Date.now() - startTime) / 1000);
      console.log(`[AutoEnrich] 自动扩充流程完成，耗时 ${duration} 秒`);
    } catch (error) {
      console.error('[AutoEnrich] 自动扩充流程失败:', error);
    }
  }
}
