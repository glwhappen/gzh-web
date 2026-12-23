import { NextRequest, NextResponse } from 'next/server';
import { Pool } from 'pg';

/**
 * POST /api/admin/grant-task-queue-permissions - 授予 task_queue 表权限
 */
export async function POST(request: NextRequest) {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    console.log('[API] 开始授予 task_queue 表权限');
    
    const client = await pool.connect();
    
    const sql = `
GRANT ALL PRIVILEGES ON TABLE task_queue TO anon;
GRANT ALL PRIVILEGES ON TABLE task_queue TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE task_queue_id_seq TO anon;
GRANT USAGE, SELECT ON SEQUENCE task_queue_id_seq TO authenticated;
    `;
    
    await client.query(sql);
    
    client.release();
    
    console.log('[API] task_queue 表权限授予成功');
    
    return NextResponse.json({
      success: true,
      message: 'task_queue 表权限授予成功'
    });
  } catch (error) {
    console.error('[API] 授予 task_queue 表权限失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  } finally {
    await pool.end();
  }
}
