import { NextRequest, NextResponse } from 'next/server';
import { Pool } from 'pg';

export async function POST(request: NextRequest) {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    const client = await pool.connect();
    
    await client.query(`
      CREATE OR REPLACE FUNCTION search_official_accounts_weighted(
        search_keyword TEXT,
        limit_count INTEGER DEFAULT 20
      )
      RETURNS SETOF official_accounts
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RETURN QUERY
        SELECT oa.*
        FROM official_accounts oa
        LEFT JOIN accounts a ON oa.account_id = a.id
        WHERE 
          oa.nickname ILIKE '%' || search_keyword || '%'
          OR oa.alias ILIKE '%' || search_keyword || '%'
          OR oa.signature ILIKE '%' || search_keyword || '%'
        ORDER BY
          CASE
            WHEN oa.nickname ILIKE '%' || search_keyword || '%' THEN 3
            WHEN oa.alias ILIKE '%' || search_keyword || '%' THEN 2
            WHEN oa.signature ILIKE '%' || search_keyword || '%' THEN 1
            ELSE 0
          END DESC,
          oa.article_count DESC NULLS LAST,
          oa.last_synced_at DESC NULLS LAST
        LIMIT limit_count;
      END;
      $$;
    `);

    client.release();

    return NextResponse.json({ 
      success: true, 
      message: '搜索函数创建成功！' 
    });
  } catch (error) {
    console.error('创建函数失败:', error);
    return NextResponse.json({ 
      error: '创建函数失败', 
      details: error instanceof Error ? error.message : String(error) 
    }, { status: 500 });
  } finally {
    await pool.end();
  }
}
