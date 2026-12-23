import { NextRequest, NextResponse } from 'next/server';
import { analyzeText, summarizeText, translateText, chat } from '@/lib/llm';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action, text, task, targetLanguage, prompt, systemPrompt } = body;

    let result: string;

    switch (action) {
      case 'analyze':
        if (!text || !task) {
          return NextResponse.json(
            { error: '缺少必要参数：text 或 task' },
            { status: 400 }
          );
        }
        result = await analyzeText(text, task);
        break;

      case 'summarize':
        if (!text) {
          return NextResponse.json(
            { error: '缺少必要参数：text' },
            { status: 400 }
          );
        }
        const maxLength = body.maxLength;
        result = await summarizeText(text, maxLength);
        break;

      case 'translate':
        if (!text || !targetLanguage) {
          return NextResponse.json(
            { error: '缺少必要参数：text 或 targetLanguage' },
            { status: 400 }
          );
        }
        result = await translateText(text, targetLanguage);
        break;

      case 'chat':
        if (!prompt) {
          return NextResponse.json(
            { error: '缺少必要参数：prompt' },
            { status: 400 }
          );
        }
        result = await chat(prompt, systemPrompt);
        break;

      default:
        return NextResponse.json(
          { error: '不支持的操作类型' },
          { status: 400 }
        );
    }

    return NextResponse.json({ success: true, result });
  } catch (error) {
    console.error('LLM API 调用失败:', error);
    return NextResponse.json(
      { 
        error: '调用大模型失败', 
        details: error instanceof Error ? error.message : String(error) 
      },
      { status: 500 }
    );
  }
}
