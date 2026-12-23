import { NextResponse } from 'next/server';
import { Pool } from 'pg';

export async function POST() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    const client = await pool.connect();
    
    await client.query(`
      CREATE TABLE IF NOT EXISTS app_config (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT NOT NULL,
        description TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      )
    `);

    await client.query(`
      INSERT INTO app_config (key, value, description)
      VALUES (
        'ai_generation_prompt',
        '你是一位专业的公众号文章编辑，擅长从多篇文章中提炼核心观点，创作出有深度、有见解的原创文章。

现在给你{articleCount}篇文章，请你{topicInstruction}综合分析这些文章的核心内容，提炼关键观点，创作一篇新的原创文章。

要求：
1. 标题要吸引人，能准确概括文章主旨
2. 结构清晰，有引言、正文、结语
3. 观点鲜明，论据充分
4. 语言流畅，易于阅读
5. 字数控制在1500-2500字
6. 要有自己的见解和分析，不是简单的拼凑
7. **必须使用HTML格式输出，不要使用Markdown格式**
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

请开始创作（直接输出HTML内容，不要包含\`\`\`html等代码块标记）：',
        'AI 生成文章的提示词模板'
      )
      ON CONFLICT (key) DO NOTHING
    `);
    
    client.release();
    
    return NextResponse.json({
      success: true,
      message: '迁移成功：创建 app_config 表',
    });
    
  } catch (error) {
    console.error('迁移失败:', error);
    return NextResponse.json({
      success: false,
      error: String(error),
    }, { status: 500 });
  } finally {
    await pool.end();
  }
}
