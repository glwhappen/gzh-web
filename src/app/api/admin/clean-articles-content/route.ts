import { NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { cleanArticleContent } from '../../articles/[appmsgid]/fetch-content';

export async function POST() {
  const supabase = getSupabaseClient();
  
  try {
    // 获取所有有内容的文章
    const { data: articles, error: fetchError } = await supabase
      .from('articles')
      .select('id, appmsgid, content')
      .not('content', 'is', null);
    
    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }
    
    let updatedCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];
    
    for (const article of articles || []) {
      if (!article.content) continue;
      
      const originalLength = article.content.length;
      const cleaned = cleanArticleContent(article.content);
      const newLength = cleaned.length;
      
      // 内容有变化就更新
      if (cleaned !== article.content) {
        const { error: updateError } = await supabase
          .from('articles')
          .update({ content: cleaned })
          .eq('id', article.id);
        
        if (updateError) {
          errors.push(`${article.appmsgid}: ${updateError.message}`);
        } else {
          updatedCount++;
        }
      } else {
        skippedCount++;
      }
    }
    
    return NextResponse.json({
      success: true,
      total: articles?.length || 0,
      updated: updatedCount,
      skipped: skippedCount,
      errors: errors.length > 0 ? errors : undefined
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
