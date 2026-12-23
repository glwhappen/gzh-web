import { NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

export async function POST() {
  const client = getSupabaseClient();
  const results: string[] = [];
  
  try {
    // 直接执行原生 SQL 来修改表结构
    // 使用 Supabase 的 rpc 调用
    
    // 方法：创建新表，迁移数据，删除旧表，重命名
    // 由于 Supabase 不允许直接执行 DDL，我们需要手动操作
    
    // 先检查当前 appmsgid 的类型
    const { data: sampleData, error: sampleError } = await client
      .from('articles')
      .select('appmsgid')
      .limit(1);
    
    if (sampleError) {
      results.push(`查询失败: ${sampleError.message}`);
    } else {
      results.push(`当前 appmsgid 类型: ${typeof sampleData?.[0]?.appmsgid}`);
    }
    
    // 尝试插入一条测试数据来验证
    const testAppmsgid = 'test_' + Date.now();
    const { error: insertError } = await client
      .from('articles')
      .insert({
        appmsgid: testAppmsgid,
        fakeid: 'MzIzNjc1NzUzMw==',
        title: '测试文章',
      });
    
    if (insertError) {
      results.push(`插入测试失败: ${insertError.message}`);
    } else {
      results.push(`插入测试成功，appmsgid 类型为 varchar`);
      // 删除测试数据
      await client.from('articles').delete().eq('appmsgid', testAppmsgid);
    }
    
    return NextResponse.json({ 
      success: true, 
      results,
      message: 'Migration check completed'
    });
  } catch (error) {
    return NextResponse.json({ 
      success: false, 
      results,
      error: error instanceof Error ? error.message : 'Unknown error' 
    }, { status: 500 });
  }
}
