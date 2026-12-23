import { NextResponse } from 'next/server';
import { Pool } from 'pg';

export async function POST() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    const sql = `
-- 更新公众号列表函数，添加缺失的排序字段
CREATE OR REPLACE FUNCTION get_official_accounts_with_count(
    p_page INTEGER DEFAULT 1,
    p_page_size INTEGER DEFAULT 12,
    p_sort_by TEXT DEFAULT 'last_synced_at',
    p_sort_order TEXT DEFAULT 'desc',
    p_service_type INTEGER DEFAULT NULL,
    p_verify_status INTEGER DEFAULT NULL
)
RETURNS TABLE (
    fakeid VARCHAR,
    nickname VARCHAR,
    alias VARCHAR,
    round_head_img TEXT,
    service_type INTEGER,
    signature TEXT,
    verify_status INTEGER,
    account_id INTEGER,
    last_article_time TIMESTAMP WITH TIME ZONE,
    last_synced_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE,
    dajiala_id INTEGER,
    fans BIGINT,
    avg_top_read INTEGER,
    avg_top_praise INTEGER,
    dajiala_index REAL,
    week_articles INTEGER,
    mp_fetch_sum INTEGER,
    original_count INTEGER,
    register_time VARCHAR,
    latest_publish VARCHAR,
    zhuti VARCHAR,
    industry VARCHAR,
    area VARCHAR,
    qrcode TEXT,
    wechat_article_count INTEGER,
    synced_article_count INTEGER,
    is_syncing BOOLEAN,
    article_count BIGINT,
    content_count BIGINT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_offset INTEGER;
    v_sort_expr TEXT;
BEGIN
    v_offset := (p_page - 1) * p_page_size;

    -- 构建排序表达式
    CASE p_sort_by
        WHEN 'lastArticleTime' THEN v_sort_expr := 'last_article_time';
        WHEN 'articleCount' THEN v_sort_expr := 'article_count';
        WHEN 'contentCount' THEN v_sort_expr := 'content_count';
        WHEN 'wechatArticleCount' THEN v_sort_expr := 'wechat_article_count';
        WHEN 'nickname' THEN v_sort_expr := 'nickname';
        ELSE v_sort_expr := 'last_synced_at';
    END CASE;

    IF p_sort_order = 'asc' THEN
        v_sort_expr := v_sort_expr || ' ASC NULLS LAST';
    ELSE
        v_sort_expr := v_sort_expr || ' DESC NULLS LAST';
    END IF;

    RETURN QUERY EXECUTE format(
        'SELECT
            oa.fakeid,
            oa.nickname,
            oa.alias,
            oa.round_head_img,
            oa.service_type,
            oa.signature,
            oa.verify_status,
            oa.account_id,
            oa.last_article_time,
            oa.last_synced_at,
            oa.created_at,
            oa.dajiala_id,
            oa.fans,
            oa.avg_top_read,
            oa.avg_top_praise,
            oa.dajiala_index,
            oa.week_articles,
            oa.mp_fetch_sum,
            oa.original_count,
            oa.register_time,
            oa.latest_publish,
            oa.zhuti,
            oa.industry,
            oa.area,
            oa.qrcode,
            oa.wechat_article_count,
            oa.synced_article_count,
            oa.is_syncing,
            COALESCE(a.cnt, 0) AS article_count,
            COALESCE(c.cnt, 0) AS content_count
        FROM official_accounts oa
        LEFT JOIN (SELECT fakeid, COUNT(*) AS cnt FROM articles WHERE is_deleted = false GROUP BY fakeid) a ON oa.fakeid = a.fakeid
        LEFT JOIN (SELECT fakeid, COUNT(*) AS cnt FROM articles WHERE is_deleted = false AND content IS NOT NULL AND content != \'\' GROUP BY fakeid) c ON oa.fakeid = c.fakeid
        WHERE (%L::INTEGER IS NULL OR oa.service_type = %L)
          AND (%L::INTEGER IS NULL OR oa.verify_status = %L)
        ORDER BY %s
        LIMIT %L OFFSET %L',
        p_service_type, p_service_type,
        p_verify_status, p_verify_status,
        v_sort_expr,
        p_page_size, v_offset
    );
END;
$$;

-- 授权
GRANT EXECUTE ON FUNCTION get_official_accounts_with_count TO anon;
GRANT EXECUTE ON FUNCTION get_official_accounts_with_count TO service_role;
    `;

    const client = await pool.connect();
    await client.query(sql);
    client.release();

    return NextResponse.json({
      success: true,
      message: '数据库函数更新成功',
    });
  } catch (error) {
    console.error('更新数据库函数失败:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : '更新失败',
      },
      { status: 500 }
    );
  } finally {
    await pool.end();
  }
}
