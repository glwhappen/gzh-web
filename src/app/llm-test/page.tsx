'use client';

import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2 } from 'lucide-react';

export default function LLMTestPage() {
  const [action, setAction] = useState('chat');
  const [text, setText] = useState('');
  const [task, setTask] = useState('');
  const [targetLanguage, setTargetLanguage] = useState('中文');
  const [prompt, setPrompt] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [maxLength, setMaxLength] = useState<number>();
  const [result, setResult] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    setLoading(true);
    setError('');
    setResult('');

    try {
      const response = await fetch('/api/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          text,
          task,
          targetLanguage,
          prompt,
          systemPrompt,
          maxLength,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || '请求失败');
      }

      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl">
      <Card>
        <CardHeader>
          <CardTitle>大模型 API 测试</CardTitle>
          <CardDescription>
            测试大模型的各种功能：聊天、分析、总结、翻译
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label>操作类型</Label>
            <Select value={action} onValueChange={setAction}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="chat">聊天</SelectItem>
                <SelectItem value="analyze">文本分析</SelectItem>
                <SelectItem value="summarize">文本总结</SelectItem>
                <SelectItem value="translate">文本翻译</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {action === 'chat' && (
            <>
              <div className="space-y-2">
                <Label>系统提示（可选）</Label>
                <Textarea
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="例如：你是一个专业的编程助手"
                  rows={2}
                />
              </div>
              <div className="space-y-2">
                <Label>用户输入</Label>
                <Textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="输入你的问题..."
                  rows={3}
                />
              </div>
            </>
          )}

          {action === 'analyze' && (
            <>
              <div className="space-y-2">
                <Label>要分析的文本</Label>
                <Textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="粘贴要分析的文本..."
                  rows={4}
                />
              </div>
              <div className="space-y-2">
                <Label>分析任务</Label>
                <Input
                  value={task}
                  onChange={(e) => setTask(e.target.value)}
                  placeholder="例如：提取关键词、分析情感、判断主题"
                />
              </div>
            </>
          )}

          {action === 'summarize' && (
            <>
              <div className="space-y-2">
                <Label>要总结的文本</Label>
                <Textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="粘贴要总结的文本..."
                  rows={6}
                />
              </div>
              <div className="space-y-2">
                <Label>最大长度（可选）</Label>
                <Input
                  type="number"
                  value={maxLength || ''}
                  onChange={(e) => setMaxLength(e.target.value ? Number(e.target.value) : undefined)}
                  placeholder="例如：50"
                />
              </div>
            </>
          )}

          {action === 'translate' && (
            <>
              <div className="space-y-2">
                <Label>要翻译的文本</Label>
                <Textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="粘贴要翻译的文本..."
                  rows={4}
                />
              </div>
              <div className="space-y-2">
                <Label>目标语言</Label>
                <Select value={targetLanguage} onValueChange={setTargetLanguage}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="中文">中文</SelectItem>
                    <SelectItem value="英文">英文</SelectItem>
                    <SelectItem value="日文">日文</SelectItem>
                    <SelectItem value="韩文">韩文</SelectItem>
                    <SelectItem value="法文">法文</SelectItem>
                    <SelectItem value="德文">德文</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}

          <Button onClick={handleSubmit} disabled={loading} className="w-full">
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {loading ? '处理中...' : '提交'}
          </Button>

          {error && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-700">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-2">
              <Label>结果</Label>
              <div className="p-4 bg-gray-50 border rounded-lg whitespace-pre-wrap">
                {result}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
