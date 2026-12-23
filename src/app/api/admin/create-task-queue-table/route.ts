import { NextRequest, NextResponse } from 'next/server';
import { Pool } from 'pg';

/**
 * POST /api/admin/create-task-queue-table - 创建 task_queue 表
 */
export async function POST(request: NextRequest) {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    console.log('[API] 开始创建 task_queue 表');
    
    const client = await pool.connect();
    
    const sql = `
CREATE TABLE IF NOT EXISTS task_queue (
  id SERIAL PRIMARY KEY,
  task_type VARCHAR(50) NOT NULL,
  priority INTEGER DEFAULT 0,
  status VARCHAR(20) DEFAULT 'pending',
  payload JSONB NOT NULL,
  base_url VARCHAR(100),
  request_url TEXT,
  request_method VARCHAR(10) DEFAULT 'GET',
  request_headers JSONB,
  request_body JSONB,
  related_id VARCHAR(100),
  related_type VARCHAR(50),
  page_index INTEGER DEFAULT 0,
  page_total INTEGER,
  retry_count INTEGER DEFAULT 0,
  max_retry INTEGER DEFAULT 3,
  last_error TEXT,
  last_response JSONB,
  result_count INTEGER DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  started_at TIMESTAMP WITH TIME ZONE,
  completed_at TIMESTAMP WITH TIME ZONE,
  next_run_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_queue_status ON task_queue(status);
CREATE INDEX IF NOT EXISTS idx_task_queue_next_run_at ON task_queue(next_run_at);
CREATE INDEX IF NOT EXISTS idx_task_queue_priority ON task_queue(priority DESC);
CREATE INDEX IF NOT EXISTS idx_task_queue_base_url ON task_queue(base_url);
CREATE INDEX IF NOT EXISTS idx_task_queue_related ON task_queue(related_id, related_type);
    `;
    
    await client.query(sql);
    
    client.release();
    
    console.log('[API] task_queue 表创建成功');
    
    return NextResponse.json({
      success: true,
      message: 'task_queue 表创建成功'
    });
  } catch (error) {
    console.error('[API] 创建 task_queue 表失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  } finally {
    await pool.end();
  }
}
