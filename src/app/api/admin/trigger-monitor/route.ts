import { NextRequest, NextResponse } from 'next/server';
import { MonitorService } from '@/lib/monitor-service';

/**
 * POST /api/admin/trigger-monitor - 手动触发监听扫描
 */
export async function POST(request: NextRequest) {
  try {
    console.log('[API] 手动触发监听扫描');
    
    await MonitorService.runMonitorScan();
    
    return NextResponse.json({
      success: true,
      message: '监听扫描已触发'
    });
  } catch (error) {
    console.error('[API] 监听扫描失败:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
}
