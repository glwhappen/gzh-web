# 大模型 API 使用指南

## 概述

本项目已集成 Coze 大模型 API，可以方便地调用 GPT-5 等大模型进行文本分析、总结、翻译等任务。

## 文件位置

- 核心实现：`/src/lib/llm.ts`
- API 提供商：Coze (https://integration.coze.cn)
- 默认模型：gpt-5-4-260305

## 快速开始

### 1. 简单聊天

```typescript
import { chat } from '@/lib/llm';

// 简单对话
const response = await chat('你好，请介绍一下你自己');
console.log(response);
```

### 2. 带系统提示的聊天

```typescript
import { chat } from '@/lib/llm';

const response = await chat(
  '如何学习 TypeScript？',
  '你是一个专业的编程助手，擅长给出简洁、实用的建议。'
);
console.log(response);
```

### 3. 文本分析

```typescript
import { analyzeText } from '@/lib/llm';

const text = '人工智能是计算机科学的一个分支...';
const result = await analyzeText(text, '提取这段文本的关键词');
console.log(result);
```

### 4. 文本总结

```typescript
import { summarizeText } from '@/lib/llm';

const longText = `
  Next.js 是一个用于构建 Web 应用程序的 React 框架。
  它提供了许多开箱即用的功能...
`;
const summary = await summarizeText(longText, 50); // 限制 50 字
console.log(summary);
```

### 5. 文本翻译

```typescript
import { translateText } from '@/lib/llm';

const translated = await translateText('Hello, World!', '中文');
console.log(translated); // 你好，世界！
```

### 6. 自定义对话

```typescript
import { callLLM } from '@/lib/llm';

const response = await callLLM({
  messages: [
    { role: 'system', content: '你是一个专业的编程助手' },
    { role: 'user', content: '什么是 TypeScript？' }
  ],
  temperature: 0.7,  // 控制创造性（0-2，越高越随机）
  max_tokens: 1000,  // 限制输出长度
});
console.log(response);
```

## API 接口说明

### `callLLM(options: ChatCompletionOptions): Promise<string>`

核心函数，调用大模型 API。

**参数：**
- `messages`: 对话消息数组
  - `role`: 'system' | 'user' | 'assistant'
  - `content`: 消息内容
- `model`: 模型名称（可选，默认：'gpt-5-4-260305'）
- `temperature`: 温度参数（可选，0-2）
- `max_tokens`: 最大 token 数（可选）
- `stream`: 是否流式输出（可选，默认：false）

**返回：**
- Promise<string>: AI 的回复内容

### `chat(prompt: string, systemPrompt?: string): Promise<string>`

简单聊天函数。

**参数：**
- `prompt`: 用户输入
- `systemPrompt`: 系统提示（可选）

**返回：**
- Promise<string>: AI 的回复

### `analyzeText(text: string, task: string): Promise<string>`

分析文本。

**参数：**
- `text`: 要分析的文本
- `task`: 任务描述

**返回：**
- Promise<string>: 分析结果

### `summarizeText(text: string, maxLength?: number): Promise<string>`

总结文本。

**参数：**
- `text`: 要总结的文本
- `maxLength`: 最大长度（可选）

**返回：**
- Promise<string>: 总结结果

### `translateText(text: string, targetLanguage: string): Promise<string>`

翻译文本。

**参数：**
- `text`: 要翻译的文本
- `targetLanguage`: 目标语言

**返回：**
- Promise<string>: 翻译结果

## 使用场景示例

### 场景 1: 文章内容分析

```typescript
import { analyzeText } from '@/lib/llm';

// 分析文章情感
const sentiment = await analyzeText(articleContent, '分析这篇文章的情感倾向');

// 提取关键信息
const keywords = await analyzeText(articleContent, '提取文章的 5 个关键词');

// 生成摘要
const summary = await summarizeText(articleContent, 100);
```

### 场景 2: 公众号文章分类

```typescript
import { analyzeText } from '@/lib/llm';

// 判断文章类型
const category = await analyzeText(
  articleTitle + '\n' + articleContent,
  '判断这篇文章属于哪个类别：技术、生活、娱乐、财经、其他'
);
```

### 场景 3: 智能问答

```typescript
import { chat } from '@/lib/llm';

// 基于上下文的问答
const answer = await chat(
  '这篇文章主要讲了什么？',
  `你是一个阅读助手，请根据以下文章内容回答问题：\n\n${articleContent}`
);
```

### 场景 4: 内容生成

```typescript
import { callLLM } from '@/lib/llm';

// 生成文章标题
const title = await callLLM({
  messages: [
    { 
      role: 'system', 
      content: '你是一个专业的标题生成助手，擅长生成吸引人的标题。' 
    },
    { 
      role: 'user', 
      content: `请为以下文章生成 3 个标题：\n\n${articleContent}` 
    }
  ],
  temperature: 0.8,  // 更高的创造性
});
```

## 注意事项

1. **API Key 安全**：API Key 已硬编码在代码中，生产环境建议使用环境变量
2. **错误处理**：所有函数都会抛出异常，请使用 try-catch 处理
3. **性能考虑**：大模型 API 调用较慢，建议异步处理或显示加载状态
4. **成本控制**：注意 token 使用量，避免不必要的调用
5. **流式响应**：API 默认返回流式数据，工具已自动处理

## 环境变量配置（推荐）

为了安全，建议将 API Key 配置到环境变量：

```bash
# .env
COZE_API_KEY=your_api_key_here
```

然后修改 `llm.ts`：

```typescript
const COZE_API_KEY = process.env.COZE_API_KEY || 'default_key';
```

## 错误处理示例

```typescript
import { chat } from '@/lib/llm';

try {
  const response = await chat('你好');
  console.log(response);
} catch (error) {
  console.error('调用大模型失败:', error);
  // 处理错误，如显示错误提示
}
```

## 性能优化建议

1. **缓存结果**：对于相同的输入，可以缓存结果避免重复调用
2. **批量处理**：多个独立的任务可以并行调用
3. **超时设置**：为长时间运行的任务设置超时
4. **降级方案**：API 不可用时提供备选方案

```typescript
// 并行处理多个任务
const [summary, keywords, sentiment] = await Promise.all([
  summarizeText(text),
  analyzeText(text, '提取关键词'),
  analyzeText(text, '分析情感'),
]);
```

## 总结

大模型 API 工具已封装完成，可以方便地在项目中使用。主要优势：

- ✅ 简单易用的 API 接口
- ✅ 支持多种常见任务（聊天、分析、总结、翻译）
- ✅ 自动处理流式响应
- ✅ TypeScript 类型支持
- ✅ 错误处理机制

后续可以根据实际需求扩展更多功能，如：
- 多轮对话管理
- 上下文记忆
- 流式输出到前端
- 自定义模型参数
- 批量处理优化
