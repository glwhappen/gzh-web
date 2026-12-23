import { NextResponse } from 'next/server';
import { Pool } from 'pg';

export async function POST() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    const client = await pool.connect();
    
    await client.query(`
      ALTER TABLE articles 
      ADD COLUMN IF NOT EXISTS source_articles JSONB;
    `);
    
    await client.query(`
      COMMENT ON COLUMN articles.source_articles IS 'AI生成文章的源文章列表';
    `);
    
    client.release();
    
    return NextResponse.json({
      success: true,
      message: '迁移成功：添加 source_articles 字段',
    });
    
  } catch (error) {
    console.error('迁移失败:', error);
    return NextResponse.json({
      success: false,
      error: '迁移失败',
    }, { status: 500 });
  } finally {
    await pool.end();
  }
}
