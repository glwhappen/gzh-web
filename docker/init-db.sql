-- 微信公众号文章管理系统 - 数据库初始化脚本
-- 适用于 PostgreSQL 16+

-- ============================================
-- 1. 创建角色（PostgREST 需要）
-- ============================================

-- anon 角色（PostgREST 匿名访问角色）
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
END $$;

-- authenticator 角色（PostgREST 连接角色）
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticator') THEN
        CREATE ROLE authenticator NOLOGIN;
    END IF;
END $$;

GRANT anon TO authenticator;

-- ============================================
-- 2. 创建表
-- ============================================

-- 健康检查表
CREATE TABLE IF NOT EXISTS health_check (
    id SERIAL PRIMARY KEY,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 账号配置表
CREATE TABLE IF NOT EXISTS accounts (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100),
    cookie TEXT NOT NULL,
    token VARCHAR(50) NOT NULL,
    fingerprint VARCHAR(100),
    is_valid BOOLEAN DEFAULT TRUE NOT NULL,
    is_default BOOLEAN DEFAULT FALSE NOT NULL,
    last_used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS accounts_is_valid_idx ON accounts(is_valid);
CREATE INDEX IF NOT EXISTS accounts_is_default_idx ON accounts(is_default);

-- 搜索关键词缓存表
CREATE TABLE IF NOT EXISTS search_keywords (
    id SERIAL PRIMARY KEY,
    keyword VARCHAR(200) NOT NULL,
    account_id INTEGER REFERENCES accounts(id),
    total_count INTEGER DEFAULT 0 NOT NULL,
    searched_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS search_keywords_keyword_idx ON search_keywords(keyword);
CREATE INDEX IF NOT EXISTS search_keywords_account_id_idx ON search_keywords(account_id);

-- 公众号表
CREATE TABLE IF NOT EXISTS official_accounts (
    fakeid VARCHAR(100) PRIMARY KEY,
    nickname VARCHAR(200) NOT NULL,
    alias VARCHAR(100),
    round_head_img TEXT,
    service_type INTEGER,
    signature TEXT,
    verify_status INTEGER,
    account_id INTEGER REFERENCES accounts(id),
    last_article_time TIMESTAMP WITH TIME ZONE,
    last_synced_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    -- 大家拉数据
    dajiala_id INTEGER,
    fans BIGINT,
    avg_top_read INTEGER,
    avg_top_praise INTEGER,
    dajiala_index REAL,
    week_articles INTEGER,
    mp_fetch_sum INTEGER,
    original_count INTEGER,
    register_time VARCHAR(50),
    latest_publish VARCHAR(50),
    zhuti VARCHAR(200),
    industry VARCHAR(100),
    area VARCHAR(100),
    qrcode TEXT,
    -- 微信文章统计
    wechat_article_count INTEGER,
    synced_article_count INTEGER,
    -- 同步状态
    is_syncing BOOLEAN DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS official_accounts_account_id_idx ON official_accounts(account_id);
CREATE INDEX IF NOT EXISTS official_accounts_last_synced_at_idx ON official_accounts(last_synced_at);
CREATE INDEX IF NOT EXISTS official_accounts_dajiala_id_idx ON official_accounts(dajiala_id);

-- 文章表
CREATE TABLE IF NOT EXISTS articles (
    id SERIAL PRIMARY KEY,
    appmsgid VARCHAR(50) NOT NULL UNIQUE,
    fakeid VARCHAR(100) NOT NULL REFERENCES official_accounts(fakeid),
    title VARCHAR(500),
    cover TEXT,
    link TEXT,
    digest TEXT,
    author_name VARCHAR(100),
    create_time TIMESTAMP WITH TIME ZONE,
    update_time TIMESTAMP WITH TIME ZONE,
    publish_type INTEGER,
    is_deleted BOOLEAN DEFAULT FALSE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    -- 文章正文内容（HTML）
    content TEXT,
    -- 内容抓取时间
    content_fetched_at TIMESTAMP WITH TIME ZONE,
    -- 文章元数据（JSONB）
    metadata JSONB
);

CREATE INDEX IF NOT EXISTS articles_fakeid_idx ON articles(fakeid);
CREATE INDEX IF NOT EXISTS articles_create_time_idx ON articles(create_time);

-- 微信请求日志表
CREATE TABLE IF NOT EXISTS wechat_request_logs (
    id SERIAL PRIMARY KEY,
    request_type VARCHAR(20) NOT NULL,
    account_id INTEGER REFERENCES accounts(id),
    fakeid VARCHAR(100),
    keyword VARCHAR(200),
    request_url TEXT,
    request_params TEXT,
    response_status INTEGER,
    wechat_ret_code INTEGER,
    wechat_err_msg VARCHAR(500),
    is_success BOOLEAN NOT NULL,
    result_count INTEGER,
    duration_ms INTEGER,
    error_message TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS wechat_request_logs_request_type_idx ON wechat_request_logs(request_type);
CREATE INDEX IF NOT EXISTS wechat_request_logs_account_id_idx ON wechat_request_logs(account_id);
CREATE INDEX IF NOT EXISTS wechat_request_logs_created_at_idx ON wechat_request_logs(created_at);
CREATE INDEX IF NOT EXISTS wechat_request_logs_is_success_idx ON wechat_request_logs(is_success);

-- ============================================
-- 3. 创建存储函数
-- ============================================

-- 获取公众号列表（含文章数量）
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

-- ============================================
-- 4. 授权 PostgREST 访问
-- ============================================

-- service_role 角色（完全访问权限，跳过 RLS）
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN;
    END IF;
END $$;

GRANT service_role TO authenticator;

GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 允许 anon 和 service_role 角色执行存储函数
GRANT EXECUTE ON FUNCTION get_official_accounts_with_count TO anon;
GRANT EXECUTE ON FUNCTION get_official_accounts_with_count TO service_role;

-- ============================================
-- 5. 插入健康检查记录
-- ============================================

INSERT INTO health_check (updated_at) VALUES (NOW());
