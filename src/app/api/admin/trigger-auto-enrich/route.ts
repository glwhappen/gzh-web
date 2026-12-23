import { NextResponse } from 'next/server';
import { AutoEnrichService } from '@/lib/auto-enrich-service';

export async function POST() {
  try {
    console.log('[API] 手动触发自动扩充流程');
    
    await AutoEnrichService.runAutoEnrich();
    
    return NextResponse.json({
      success: true,
      message: '自动扩充流程已完成',
    });
  } catch (error) {
    console.error('[API] 自动扩充流程失败:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : '自动扩充失败',
      },
      { status: 500 }
    );
  }
}
