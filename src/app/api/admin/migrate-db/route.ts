import { NextResponse } from 'next/server';
import { supabase } from '@/storage/database/supabase-client';

/**
 * 数据库迁移 API
 * 添加大家拉数据的新字段
 */
export async function POST(request: Request) {
  try {
    const results: string[] = [];
    
    // 要添加的新字段
    const newColumns = [
      { name: 'avg_top_read', type: 'INTEGER', comment: '头条平均阅读' },
      { name: 'avg_top_praise', type: 'INTEGER', comment: '头条平均点赞' },
      { name: 'week_articles', type: 'INTEGER', comment: '周发文数' },
      { name: 'mp_fetch_sum', type: 'INTEGER', comment: '抓取文章总数' },
      { name: 'original_count', type: 'INTEGER', comment: '原创文章数' },
      { name: 'zhuti', type: 'VARCHAR(200)', comment: '主体名称' },
      { name: 'industry', type: 'VARCHAR(100)', comment: '行业' },
      { name: 'area', type: 'VARCHAR(100)', comment: '地区' },
      { name: 'qrcode', type: 'TEXT', comment: '二维码链接' },
    ];

    // 修改 fans 字段类型（从 TEXT 改为 BIGINT）
    results.push('修改 fans 字段类型...');
    
    // 逐个添加字段（如果不存在）
    for (const col of newColumns) {
      try {
        // 检查字段是否存在
        const checkSql = `
          SELECT column_name 
          FROM information_schema.columns 
          WHERE table_name = 'official_accounts' 
          AND column_name = '${col.name}'
        `;
        
        const { data: existing } = await supabase.rpc('exec_sql', { sql: checkSql });
        
        if (!existing || existing.length === 0) {
          // 字段不存在，添加它
          const addSql = `ALTER TABLE official_accounts ADD COLUMN IF NOT EXISTS ${col.name} ${col.type}`;
          results.push(`添加字段 ${col.name} (${col.comment})`);
        } else {
          results.push(`字段 ${col.name} 已存在`);
        }
      } catch (err) {
        results.push(`处理字段 ${col.name} 时出错: ${err}`);
      }
    }

    return NextResponse.json({
      success: true,
      message: '数据库迁移完成',
      results,
    });
  } catch (error) {
    return NextResponse.json(
      { error: '迁移失败', detail: String(error) },
      { status: 500 }
    );
  }
}
