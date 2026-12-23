/**
 * 大模型 API 调用工具
 * 用于调用 Coze API 的大模型接口
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionOptions {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
}

export interface ChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

const COZE_API_URL = process.env.COZE_API_URL || 'https://integration.coze.cn/api/v3/chat/completions';
const COZE_API_KEY = process.env.COZE_API_KEY || '';
const DEFAULT_MODEL = process.env.COZE_DEFAULT_MODEL || 'gpt-5-4-260305';

/**
 * 调用大模型 API（非流式）
 * @param options 聊天选项
 * @returns 完整的响应内容
 */
export async function callLLM(options: ChatCompletionOptions): Promise<string> {
  const { messages, model = DEFAULT_MODEL, temperature, max_tokens, stream = false } = options;

  try {
    const response = await fetch(COZE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${COZE_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens,
        stream,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`API 请求失败: ${response.status} ${response.statusText}\n${errorText}`);
    }

    if (stream) {
      return await handleStreamResponse(response);
    } else {
      const data: ChatCompletionResponse = await response.json();
      return data.choices[0]?.message?.content || '';
    }
  } catch (error) {
    console.error('调用大模型 API 失败:', error);
    throw error;
  }
}

/**
 * 处理流式响应
 * @param response Fetch Response 对象
 * @returns 完整的响应内容
 */
async function handleStreamResponse(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('无法获取响应流');
  }

  const decoder = new TextDecoder();
  let fullContent = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      const lines = chunk.split('\n');

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6);
          if (data === '[DONE]') continue;

          try {
            const parsed = JSON.parse(data);
            const content = parsed.choices?.[0]?.delta?.content;
            if (content) {
              fullContent += content;
            }
          } catch (e) {
            // 忽略解析错误
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return fullContent;
}

/**
 * 简单的聊天函数
 * @param prompt 用户输入
 * @param systemPrompt 系统提示（可选）
 * @returns AI 回复
 */
export async function chat(prompt: string, systemPrompt?: string): Promise<string> {
  const messages: ChatMessage[] = [];
  
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }
  
  messages.push({ role: 'user', content: prompt });

  return callLLM({ messages });
}

/**
 * 分析文本
 * @param text 要分析的文本
 * @param task 任务描述
 * @returns 分析结果
 */
export async function analyzeText(text: string, task: string): Promise<string> {
  const systemPrompt = '你是一个专业的文本分析助手。请根据用户的要求分析文本，并给出清晰、准确的结果。';
  
  const userPrompt = `请分析以下文本：\n\n${text}\n\n任务：${task}`;

  return chat(userPrompt, systemPrompt);
}

/**
 * 总结文本
 * @param text 要总结的文本
 * @param maxLength 最大长度（可选）
 * @returns 总结结果
 */
export async function summarizeText(text: string, maxLength?: number): Promise<string> {
  const systemPrompt = '你是一个专业的文本总结助手。请提取文本的关键信息，给出简洁、准确的总结。';
  
  let userPrompt = `请总结以下文本：\n\n${text}`;
  if (maxLength) {
    userPrompt += `\n\n要求：总结长度不超过 ${maxLength} 字。`;
  }

  return chat(userPrompt, systemPrompt);
}

/**
 * 翻译文本
 * @param text 要翻译的文本
 * @param targetLanguage 目标语言
 * @returns 翻译结果
 */
export async function translateText(text: string, targetLanguage: string): Promise<string> {
  const systemPrompt = '你是一个专业的翻译助手。请准确、流畅地翻译文本。';
  
  const userPrompt = `请将以下文本翻译成${targetLanguage}：\n\n${text}`;

  return chat(userPrompt, systemPrompt);
}
