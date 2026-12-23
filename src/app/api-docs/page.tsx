'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Copy, CheckCircle, Play, Code, Book, Terminal, ChevronDown, ChevronUp, Info, Sparkles, Link2 } from 'lucide-react';
import { PageHeader } from '@/components/page-header';

interface ApiEndpoint {
	method: 'GET' | 'POST';
	path: string;
	description: string;
	params?: { name: string; type: string; required: boolean; description: string }[];
	example?: string;
	responseExample?: string;
}

const apiEndpoints: ApiEndpoint[] = [
	{
		method: 'GET',
		path: '/api/official-accounts',
		description: '获取公众号列表',
		params: [
			{ name: 'page', type: 'number', required: false, description: '页码，默认 1' },
			{ name: 'pageSize', type: 'number', required: false, description: '每页数量，默认 12' },
			{ name: 'sortBy', type: 'string', required: false, description: '排序字段：lastSyncedAt, articleCount, nickname' },
			{ name: 'sortOrder', type: 'string', required: false, description: '排序方式：asc, desc' },
		],
		example: `curl '{origin}/api/official-accounts?page=1&pageSize=12&sortBy=lastSyncedAt&sortOrder=desc'`,
		responseExample: `{
  "success": true,
  "data": [
    {
      "fakeid": "MzI3MTA0MTk1MA==",
      "nickname": "公众号名称",
      "articleCount": 100,
      "lastSyncedAt": "2026-05-09T06:00:00Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 12,
    "total": 100,
    "totalPages": 9
  }
}`,
	},
	{
		method: 'GET',
		path: '/api/official-accounts?search={keyword}',
		description: '搜索公众号',
		params: [
			{ name: 'search', type: 'string', required: true, description: '搜索关键词' },
		],
		example: `curl '{origin}/api/official-accounts?search=科技'`,
		responseExample: `{
  "success": true,
  "source": "cache",
  "data": [
    {
      "fakeid": "MzI3MTA0MTk1MA==",
      "nickname": "科技每日推送",
      "alias": "kejimeirituisong",
      "roundHeadImg": "https://...",
      "signature": "科技资讯每日推送"
    }
  ]
}`,
	},
	{
		method: 'GET',
		path: '/api/official-accounts/{fakeid}/articles',
		description: '获取公众号文章列表',
		params: [
			{ name: 'fakeid', type: 'string', required: true, description: '公众号ID' },
			{ name: 'page', type: 'number', required: false, description: '页码，默认 1' },
			{ name: 'pageSize', type: 'number', required: false, description: '每页数量，默认 20' },
		],
		example: `curl '{origin}/api/official-accounts/MzI3MTA0MTk1MA%3D%3D/articles?page=1&pageSize=20'`,
		responseExample: `{
  "success": true,
  "data": [
    {
      "appmsgid": "2652698810",
      "title": "文章标题",
      "link": "https://mp.weixin.qq.com/s/xxx",
      "createTime": "2026-05-09T00:00:00Z",
      "hasContent": true
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 5467,
    "totalPages": 274
  }
}`,
	},
	{
		method: 'GET',
		path: '/api/articles/{appmsgid}',
		description: '获取文章详情',
		params: [
			{ name: 'appmsgid', type: 'string', required: true, description: '文章ID' },
		],
		example: `curl '{origin}/api/articles/2652698810'`,
		responseExample: `{
  "success": true,
  "data": {
    "appmsgid": "2652698810",
    "title": "文章标题",
    "content": "<html>文章内容</html>",
    "createTime": "2026-05-09T00:00:00Z"
  }
}`,
	},
	{
		method: 'POST',
		path: '/api/articles/batch-fetch-content',
		description: '批量拉取文章内容',
		params: [
			{ name: 'appmsgids', type: 'string[]', required: true, description: '文章ID数组' },
		],
		example: `curl '{origin}/api/articles/batch-fetch-content' \\
  -H 'Content-Type: application/json' \\
  --data-raw '{"appmsgids":["2652698810","2652698765"]}'`,
		responseExample: `{
  "success": true,
  "message": "成功拉取 2 篇，跳过 0 篇（已有内容），失败 0 篇",
  "results": {
    "total": 2,
    "success": 2,
    "failed": 0,
    "skipped": 0
  }
}`,
	},
	{
		method: 'POST',
		path: '/api/official-accounts/{fakeid}/monitor',
		description: '开启/关闭公众号监听',
		params: [
			{ name: 'fakeid', type: 'string', required: true, description: '公众号ID' },
			{ name: 'enabled', type: 'boolean', required: true, description: '是否开启监听' },
		],
		example: `curl '{origin}/api/official-accounts/MzI3MTA0MTk1MA%3D%3D/monitor' \\
  -H 'Content-Type: application/json' \\
  --data-raw '{"enabled":true}'`,
		responseExample: `{
  "success": true,
  "message": "已开启监听，间隔 4.0小时",
  "monitorInterval": 240
}`,
	},
];

export default function ApiPage() {
	const [expandedEndpoint, setExpandedEndpoint] = useState<number | null>(null);
	const [testPath, setTestPath] = useState('');
	const [testResult, setTestResult] = useState<string>('');
	const [copied, setCopied] = useState(false);
	const [copiedSkillUrl, setCopiedSkillUrl] = useState(false);
	const [origin, setOrigin] = useState('https://gzh.hsfp.cn');

	useEffect(() => {
		if (typeof window !== 'undefined') {
			setOrigin(window.location.origin);
		}
	}, []);

	const skillUrl = `${origin}/skill.md`;
	const formatExample = (example: string) => example.replaceAll('{origin}', origin);

	const copyToClipboard = (text: string) => {
		navigator.clipboard.writeText(text);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};

	const copySkillUrl = () => {
		navigator.clipboard.writeText(skillUrl);
		setCopiedSkillUrl(true);
		setTimeout(() => setCopiedSkillUrl(false), 2000);
	};

	const testApi = async () => {
		if (!testPath) return;
		
		setTestResult('加载中...');
		
		try {
			const response = await fetch(testPath, {
				credentials: 'include',
			});
			const data = await response.json();
			setTestResult(JSON.stringify(data, null, 2));
		} catch (error) {
			setTestResult(`错误: ${error}`);
		}
	};

	const toggleEndpoint = (index: number) => {
		setExpandedEndpoint(expandedEndpoint === index ? null : index);
	};

	return (
		<div className="min-h-screen bg-gray-50">
			<PageHeader 
				title="API 调用"
				homeLabel="首页"
			/>

			<main className="max-w-4xl mx-auto px-4 py-6">
				<Tabs defaultValue="docs" className="space-y-6">
					<TabsList>
						<TabsTrigger value="docs" className="gap-2">
							<Book className="w-4 h-4" />
							API 文档
						</TabsTrigger>
						<TabsTrigger value="test" className="gap-2">
							<Terminal className="w-4 h-4" />
							在线测试
						</TabsTrigger>
						<TabsTrigger value="examples" className="gap-2">
							<Code className="w-4 h-4" />
							代码示例
						</TabsTrigger>
					</TabsList>

					<TabsContent value="docs" className="space-y-4">
						<Alert>
							<Info className="w-4 h-4" />
							<AlertDescription>
								<strong>提示：</strong>这些 API 都是公开的，无需登录即可调用。您可以直接在浏览器或命令行中访问这些接口。
							</AlertDescription>
						</Alert>

						<Card className="overflow-hidden border-0 bg-linear-to-r from-amber-50 via-white to-orange-50 shadow-sm">
							<CardContent className="p-6">
								<div className="flex flex-col gap-5">
									<div className="space-y-2">
										<div className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-white/80 px-3 py-1 text-xs font-medium text-amber-700">
											<Sparkles className="h-3.5 w-3.5" />
											给大模型直接使用
										</div>
										<h2 className="text-2xl font-semibold tracking-tight text-gray-900">
											先把 `skill.md` 丢给模型，再让它调公开 API
										</h2>
										<p className="max-w-2xl text-sm leading-6 text-gray-600">
											`skill.md` 里已经写好了推荐调用顺序、公开接口示例，以及正文缺失时的重试策略。模型拿到这个地址后，可以直接按约定调用接口。
										</p>
									</div>

									<div className="rounded-2xl border border-amber-200/70 bg-white/90 p-3 shadow-xs">
										<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
											<div className="min-w-0">
												<div className="mb-1 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-amber-700">
													<Link2 className="h-3.5 w-3.5" />
													Skill URL
												</div>
												<Link
													href="/skill.md"
													className="block truncate font-mono text-sm text-gray-900 underline decoration-amber-300 underline-offset-4"
												>
													{skillUrl}
												</Link>
											</div>
											<Button
												type="button"
												onClick={copySkillUrl}
												className="shrink-0 gap-2 bg-gray-900 text-white hover:bg-gray-800"
											>
												{copiedSkillUrl ? <CheckCircle className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
												{copiedSkillUrl ? '已复制' : '复制链接'}
											</Button>
										</div>
									</div>
								</div>
							</CardContent>
						</Card>

						<Card>
							<CardHeader>
								<CardTitle>API 端点列表</CardTitle>
								<CardDescription>
									点击端点卡片查看详细信息和示例
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-3">
								{apiEndpoints.map((endpoint, index) => (
									<Card key={index} className="overflow-hidden">
										<CardHeader 
											className="cursor-pointer hover:bg-gray-50 transition-colors pb-3"
											onClick={() => toggleEndpoint(index)}
										>
											<div className="flex items-center justify-between">
												<div className="flex items-center gap-3">
													<Badge variant={endpoint.method === 'GET' ? 'default' : 'secondary'}>
														{endpoint.method}
													</Badge>
													<code className="text-sm font-mono">{endpoint.path}</code>
												</div>
												<div className="flex items-center gap-2">
													<span className="text-sm text-gray-500">{endpoint.description}</span>
													{expandedEndpoint === index ? (
														<ChevronUp className="w-4 h-4 text-gray-400" />
													) : (
														<ChevronDown className="w-4 h-4 text-gray-400" />
													)}
												</div>
											</div>
										</CardHeader>
										
										{expandedEndpoint === index && (
											<CardContent className="border-t pt-4 space-y-4">
												{endpoint.params && endpoint.params.length > 0 && (
													<div>
														<h4 className="font-semibold mb-2">参数</h4>
														<div className="bg-gray-50 rounded-lg p-4 space-y-2">
															{endpoint.params.map((param, i) => (
																<div key={i} className="flex items-start gap-3 text-sm">
																	<code className="font-mono text-blue-600">{param.name}</code>
																	<Badge variant="outline" className="text-xs">{param.type}</Badge>
																	{param.required && <Badge variant="destructive" className="text-xs">必需</Badge>}
																	<span className="text-gray-600">{param.description}</span>
																</div>
															))}
														</div>
													</div>
												)}

												{endpoint.example && (
													<div>
														<div className="flex items-center justify-between mb-2">
															<h4 className="font-semibold">示例请求</h4>
															<Button
																variant="ghost"
																size="sm"
																onClick={() => copyToClipboard(formatExample(endpoint.example!))}
															>
																{copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
															</Button>
														</div>
														<pre className="bg-gray-900 text-gray-100 rounded-lg p-4 overflow-x-auto text-sm">
															<code>{formatExample(endpoint.example)}</code>
														</pre>
													</div>
												)}

												{endpoint.responseExample && (
													<div>
														<h4 className="font-semibold mb-2">响应示例</h4>
														<pre className="bg-gray-50 rounded-lg p-4 overflow-x-auto text-sm">
															<code>{endpoint.responseExample}</code>
														</pre>
													</div>
												)}
											</CardContent>
										)}
									</Card>
								))}
							</CardContent>
						</Card>
					</TabsContent>

					<TabsContent value="test" className="space-y-4">
						<Alert>
							<Info className="w-4 h-4" />
							<AlertDescription>
								<strong>提示：</strong>在线测试会自动使用浏览器的 Cookie，请确保已登录。
							</AlertDescription>
						</Alert>

						<Card>
							<CardHeader>
								<CardTitle>在线测试 API</CardTitle>
								<CardDescription>
									输入完整的 API URL 进行测试
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-4">
								<div className="flex gap-2">
									<Input
										placeholder={`${origin}/api/official-accounts?page=1&pageSize=12`}
										value={testPath}
										onChange={(e) => setTestPath(e.target.value)}
									/>
									<Button onClick={testApi}>
										<Play className="w-4 h-4 mr-2" />
										测试
									</Button>
								</div>

								{testResult && (
									<div>
										<h4 className="font-semibold mb-2">响应结果</h4>
										<pre className="bg-gray-50 rounded-lg p-4 overflow-x-auto text-sm max-h-96">
											<code>{testResult}</code>
										</pre>
									</div>
								)}
							</CardContent>
						</Card>
					</TabsContent>

					<TabsContent value="examples" className="space-y-4">
						<Card>
							<CardHeader>
								<CardTitle>LLM 接入说明</CardTitle>
								<CardDescription>
									如果你是把这些接口交给大模型使用，优先从 skill 文件开始
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-3 text-sm text-gray-700">
								<p>
									公开 skill 地址：
									<Link href="/skill.md" className="ml-1 font-medium underline underline-offset-4">
										{skillUrl}
									</Link>
								</p>
								<p>
									推荐顺序：先搜索公众号，再拉公众号文章列表，最后用文章详情接口读取正文。
								</p>
								<p>
									如果正文缺失，优先重试 <code>/api/articles/{`{appmsgid}`}?withContent=true</code>，不要默认直抓微信文章页。
								</p>
							</CardContent>
						</Card>

						<Card>
							<CardHeader>
								<CardTitle>代码示例</CardTitle>
								<CardDescription>
									不同编程语言的调用示例
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-6">
								<div>
									<h4 className="font-semibold mb-2">JavaScript (Fetch)</h4>
									<pre className="bg-gray-900 text-gray-100 rounded-lg p-4 overflow-x-auto text-sm">
{`// 获取公众号列表
fetch('${origin}/api/official-accounts?page=1&pageSize=12')
  .then(res => res.json())
  .then(data => console.log(data));`}
									</pre>
								</div>

								<div>
									<h4 className="font-semibold mb-2">Python (requests)</h4>
									<pre className="bg-gray-900 text-gray-100 rounded-lg p-4 overflow-x-auto text-sm">
{`import requests

# 获取公众号列表
response = requests.get(
  '${origin}/api/official-accounts',
  params={'page': 1, 'pageSize': 12}
)
data = response.json()
print(data)`}
									</pre>
								</div>

								<div>
									<h4 className="font-semibold mb-2">cURL</h4>
									<pre className="bg-gray-900 text-gray-100 rounded-lg p-4 overflow-x-auto text-sm">
{`# 获取公众号列表
curl '${origin}/api/official-accounts?page=1&pageSize=12'`}
									</pre>
								</div>
							</CardContent>
						</Card>
					</TabsContent>
				</Tabs>
			</main>
		</div>
	);
}
