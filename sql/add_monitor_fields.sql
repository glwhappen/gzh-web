-- 添加公众号监听功能相关字段
-- 执行时间: 2026-05-09

-- 添加监听相关字段到 official_accounts 表
ALTER TABLE official_accounts 
ADD COLUMN IF NOT EXISTS monitor_enabled BOOLEAN DEFAULT FALSE NOT NULL,
ADD COLUMN IF NOT EXISTS monitor_interval INTEGER,
ADD COLUMN IF NOT EXISTS last_monitored_at TIMESTAMP WITH TIME ZONE;

-- 添加索引以提高查询性能
CREATE INDEX IF NOT EXISTS official_accounts_monitor_enabled_idx ON official_accounts(monitor_enabled);
CREATE INDEX IF NOT EXISTS official_accounts_last_monitored_at_idx ON official_accounts(last_monitored_at);

-- 注释
COMMENT ON COLUMN official_accounts.monitor_enabled IS '是否开启监听';
COMMENT ON COLUMN official_accounts.monitor_interval IS '监听间隔（分钟）';
COMMENT ON COLUMN official_accounts.last_monitored_at IS '上次监听时间';
