import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { AuthUser, getAuthUser } from '@/lib/auth';

const COZE_API_URL = process.env.COZE_API_URL || 'https://integration.coze.cn/api/v3/chat/completions';
const COZE_API_KEY = process.env.COZE_API_KEY;
const COZE_DEFAULT_MODEL = process.env.COZE_DEFAULT_MODEL || 'gpt-5-4-260305';

interface Article {
  title: string;
  digest?: string;
  content?: string;
  author_name?: string;
  create_time: string;
  link: string;
}

interface GenerateInput {
  fakeid?: string;
  keyword?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  topic?: string;
  customPrompt?: string;
}

type GenerationJobStatus = 'queued' | 'running' | 'completed' | 'failed';

interface GenerationJob {
  id: string;
  userId: string;
  status: GenerationJobStatus;
  message: string;
  createdAt: string;
  updatedAt: string;
  result?: {
    title: string;
    appmsgid: string;
    sourceCount: number;
  };
  error?: string;
}

const generationJobs = new Map<string, GenerationJob>();

function updateJob(jobId: string, patch: Partial<Omit<GenerationJob, 'id' | 'userId' | 'createdAt'>>) {
  const current = generationJobs.get(jobId);
  if (!current) return;
  generationJobs.set(jobId, {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  });
}

function pruneJobs() {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of generationJobs) {
    if (new Date(job.updatedAt).getTime() < cutoff) {
      generationJobs.delete(id);
    }
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<li>/gi, '- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractHtmlTitle(html: string): string | null {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripHtml(titleMatch[1]) : '';
  return title || null;
}

function normalizeGeneratedContent(html: string): string {
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const content = bodyMatch ? bodyMatch[1] : html;
  return content
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<html[^>]*>/gi, '')
    .replace(/<\/html>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<body[^>]*>/gi, '')
    .replace(/<\/body>/gi, '')
    .trim();
}

function buildDigest(html: string): string {
  const text = stripHtml(html);
  if (!text) return '';
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

async function getPromptTemplate(): Promise<string> {
  const supabase = getSupabaseClient();
  
  const { data: config } = await supabase
    .from('app_config')
    .select('value')
    .eq('key', 'ai_generation_prompt')
    .single();

  return config?.value || `你是一位专业的公众号文章编辑，擅长从多篇文章中提炼核心观点，创作出有深度、有见解的原创文章。

现在给你{articleCount}篇文章，请你{topicInstruction}综合分析这些文章的核心内容，提炼关键观点，创作一篇新的原创文章。

**重要：请在文章开头单独一行用【标题】标记给出文章标题，格式如下：**
【标题】你的文章标题

然后再开始正文内容。

其他要求：
1. 标题要吸引人，能准确概括文章主旨
2. 结构清晰，有引言、正文、结语
3. 观点鲜明，论据充分
4. 语言流畅，易于阅读
5. 字数控制在1500-2500字
6. 要有自己的见解和分析，不是简单的拼凑
7. **必须使用HTML格式输出正文内容，不要使用Markdown格式**
8. 使用合适的HTML标签，如：
   - <h2>标签用于二级标题
   - <h3>标签用于三级标题
   - <p>标签用于段落
   - <strong>或<b>标签用于强调重点
   - <ul>和<li>标签用于列表
   - <blockquote>标签用于引用
9. 添加适当的样式属性，如style="text-align: center;"等
10. 确保HTML格式正确，标签要闭合

参考文章：
{articlesInfo}

请开始创作：`;
}

async function generatePrompt(articles: Article[], topic?: string): Promise<string> {
  const template = await getPromptTemplate();
  
  const articlesInfo = articles.map((article, index) => {
    return `
【文章 ${index + 1}】
标题：${article.title}
作者：${article.author_name || '未知'}
时间：${new Date(article.create_time).toLocaleDateString('zh-CN')}
简介：${article.digest || '无'}
内容：${article.content ? article.content.substring(0, 2000) + '...' : '无内容'}
链接：${article.link}
`;
  }).join('\n---\n');

  const topicInstruction = topic 
    ? `请围绕"${topic}"这个主题，` 
    : '';

  return template
    .replace('{articleCount}', String(articles.length))
    .replace('{topicInstruction}', topicInstruction)
    .replace('{articlesInfo}', articlesInfo);
}

async function generateArticleWithCoze(prompt: string): Promise<string> {
  if (!COZE_API_KEY) {
    throw new Error('未配置 COZE_API_KEY');
  }

  const response = await fetch(COZE_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${COZE_API_KEY}`,
    },
    body: JSON.stringify({
      model: COZE_DEFAULT_MODEL,
      messages: [
        {
          role: 'user',
          content: prompt,
        },
      ],
      temperature: 0.7,
      max_tokens: 4000,
      stream: false,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error('[AI生成] Coze API 错误:', errorText);
    throw new Error(`Coze API 错误: ${response.status}`);
  }

  const text = await response.text();
  
  let content = '';
  const lines = text.split('\n');
  
  for (const line of lines) {
    if (line.startsWith('data: ')) {
      const jsonStr = line.substring(6).trim();
      if (jsonStr === '[DONE]') continue;
      
      try {
        const data = JSON.parse(jsonStr);
        if (data.choices && data.choices[0] && data.choices[0].delta && data.choices[0].delta.content) {
          content += data.choices[0].delta.content;
        } else if (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) {
          content = data.choices[0].message.content;
          break;
        }
      } catch (e) {
        console.error('[AI生成] 解析 JSON 失败:', jsonStr);
      }
    }
  }
  
  if (!content) {
    const data = JSON.parse(text);
    if (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) {
      content = data.choices[0].message.content;
    }
  }
  
  if (!content) {
    throw new Error('Coze API 返回数据格式错误');
  }

  return content;
}

async function generateAiInsightArticle(user: AuthUser, input: GenerateInput) {
  const supabase = getSupabaseClient();

  const { 
    fakeid, 
    keyword, 
    startDate, 
    endDate, 
    limit = 10,
    topic,
    customPrompt 
  } = input;

  let query = supabase
    .from('articles')
    .select('title, digest, content, author_name, create_time, link')
    .eq('is_deleted', false)
    .not('content', 'is', null)
    .neq('content', '');

  if (fakeid && fakeid !== 'all') {
    const fakeids = fakeid.split(',').map((id: string) => id.trim()).filter((id: string) => id);
    if (fakeids.length === 1) {
      query = query.eq('fakeid', fakeids[0]);
    } else if (fakeids.length > 1) {
      query = query.in('fakeid', fakeids);
    }
  }

  if (keyword) {
    query = query.or(`title.ilike.%${keyword}%,digest.ilike.%${keyword}%`);
  }

  if (startDate) {
    query = query.gte('create_time', startDate);
  }

  if (endDate) {
    const endDateTime = new Date(endDate);
    endDateTime.setHours(23, 59, 59, 999);
    query = query.lte('create_time', endDateTime.toISOString());
  }

  query = query
    .order('create_time', { ascending: false })
    .limit(limit);

  const { data: articles, error } = await query;

  if (error) {
    console.error('[AI生成] 查询文章失败:', error);
    throw new Error('查询文章失败');
  }

  const validArticles = articles?.filter(a => a.content && a.content.trim().length >= 100) || [];

  if (validArticles.length === 0) {
    throw new Error('没有找到有内容的文章（内容需要至少100字符）');
  }

  console.log(`[AI生成] 找到 ${validArticles.length} 篇有效文章，开始生成...`);

  const prompt = customPrompt || await generatePrompt(validArticles, topic);
  const generatedContent = await generateArticleWithCoze(prompt);

  let generatedTitle = `AI洞察：${topic || '综合分析'}`;
  let finalContent = generatedContent;
  const htmlTitle = extractHtmlTitle(generatedContent);
  if (htmlTitle) {
    generatedTitle = htmlTitle;
  }

  const titleTagMatch = generatedContent.match(/【标题】(.+?)(\n|$)/);
  if (titleTagMatch) {
    generatedTitle = titleTagMatch[1].trim();
    finalContent = generatedContent.replace(/【标题】.+?(\n|$)/, '').trim();
  } else {
    const titleMatch = generatedContent.match(/^(#{1,6}\s*|【.*?】\s*)(.+?)(\n|$)/);
    if (titleMatch) {
      generatedTitle = titleMatch[2].trim();
      finalContent = generatedContent.replace(/^(#{1,6}\s*|【.*?】\s*)(.+?)(\n|$)/, '').trim();
    }
  }
  finalContent = normalizeGeneratedContent(finalContent);

  const { data: aiAccount } = await supabase
    .from('official_accounts')
    .select('*')
    .eq('fakeid', 'ai_insight_virtual')
    .single();

  if (!aiAccount) {
    await supabase
      .from('official_accounts')
      .insert({
        fakeid: 'ai_insight_virtual',
        nickname: 'AI洞察者',
        alias: 'ai_insight',
        round_head_img: 'http://mmbiz.qpic.cn/mmbiz_png/AHeNfrqHDRRvS0aenoeOJevicAsrVq48eWLCzB11Sf7Er8JnB1fqdfHEOw3EFDvoI4mAQGQmxViaZlkgFUaFbPtw/0?wx_fmt=png',
        signature: '基于真实文章，AI智能生成的深度洞察',
        service_type: 0,
        verify_status: 0,
        account_id: null,
        created_at: new Date().toISOString(),
      });
  }

  const appmsgid = `ai_gen_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

  const { data: savedArticle, error: saveError } = await supabase
    .from('articles')
    .insert({
      appmsgid,
      fakeid: 'ai_insight_virtual',
      title: generatedTitle,
      content: finalContent,
      digest: buildDigest(finalContent),
      author_name: 'AI洞察者',
      create_time: new Date().toISOString(),
      is_deleted: false,
      generated_by_user_id: user.id,
      source_articles: validArticles.map(a => ({
        title: a.title,
        link: a.link,
        author: a.author_name,
      })),
    })
    .select()
    .single();

  if (saveError) {
    console.error('[AI生成] 保存文章失败:', saveError);
    throw new Error('保存文章失败');
  }

  console.log(`[AI生成] 文章生成成功: ${generatedTitle}`);

  return {
    title: generatedTitle,
    content: generatedContent,
    article: savedArticle,
    sourceCount: validArticles.length,
  };
}

function startGenerationJob(user: AuthUser, input: GenerateInput) {
  pruneJobs();

  const jobId = crypto.randomUUID();
  const now = new Date().toISOString();
  generationJobs.set(jobId, {
    id: jobId,
    userId: user.id,
    status: 'queued',
    message: '已加入后台生成队列',
    createdAt: now,
    updatedAt: now,
  });

  setTimeout(() => {
    updateJob(jobId, {
      status: 'running',
      message: '正在筛选文章并生成内容',
    });

    generateAiInsightArticle(user, input)
      .then((data) => {
        updateJob(jobId, {
          status: 'completed',
          message: '文章生成成功',
          result: {
            title: data.title,
            appmsgid: data.article.appmsgid,
            sourceCount: data.sourceCount,
          },
        });
      })
      .catch((error) => {
        console.error('[AI生成] 后台任务失败:', error);
        updateJob(jobId, {
          status: 'failed',
          message: '文章生成失败',
          error: error instanceof Error ? error.message : '服务器错误',
        });
      });
  }, 0);

  return generationJobs.get(jobId)!;
}

export async function GET(request: NextRequest) {
  const user = getAuthUser(request);
  if (!user) {
    return NextResponse.json({
      success: false,
      error: '请先登录',
    }, { status: 401 });
  }

  const jobId = new URL(request.url).searchParams.get('jobId');
  if (!jobId) {
    return NextResponse.json({
      success: false,
      error: '缺少 jobId',
    }, { status: 400 });
  }

  const job = generationJobs.get(jobId);
  if (!job || job.userId !== user.id) {
    return NextResponse.json({
      success: false,
      error: '任务不存在或已过期',
    }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    data: job,
  });
}

export async function POST(request: NextRequest) {
  const user = getAuthUser(request);
  if (!user) {
    return NextResponse.json({
      success: false,
      error: '请先登录后再生成 AI 洞察文章',
    }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { background, ...input } = body as GenerateInput & { background?: boolean };

    if (background) {
      const job = startGenerationJob(user, input);
      return NextResponse.json({
        success: true,
        queued: true,
        message: '已提交后台生成',
        data: job,
      }, { status: 202 });
    }

    const data = await generateAiInsightArticle(user, input);

    return NextResponse.json({
      success: true,
      message: '文章生成成功',
      data: {
        title: data.title,
        content: data.content,
        article: data.article,
        sourceCount: data.sourceCount,
      },
    });
  } catch (error) {
    console.error('[AI生成] 生成文章异常:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '服务器错误',
    }, { status: 500 });
  }
}
