CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject TEXT NOT NULL UNIQUE,
  username VARCHAR(120),
  email VARCHAR(320),
  display_name VARCHAR(200),
  avatar_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  last_seen_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS app_users_email_idx ON app_users(email);

CREATE TABLE IF NOT EXISTS user_official_account_prefs (
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  fakeid VARCHAR(100) NOT NULL REFERENCES official_accounts(fakeid) ON DELETE CASCADE,
  is_favorite BOOLEAN DEFAULT FALSE NOT NULL,
  is_monitoring BOOLEAN DEFAULT FALSE NOT NULL,
  favorite_at TIMESTAMP WITH TIME ZONE,
  monitor_enabled_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  PRIMARY KEY (user_id, fakeid)
);

CREATE INDEX IF NOT EXISTS user_oa_prefs_user_idx ON user_official_account_prefs(user_id);
CREATE INDEX IF NOT EXISTS user_oa_prefs_fakeid_idx ON user_official_account_prefs(fakeid);
CREATE INDEX IF NOT EXISTS user_oa_prefs_monitoring_idx ON user_official_account_prefs(fakeid, is_monitoring);
CREATE INDEX IF NOT EXISTS user_oa_prefs_favorite_idx ON user_official_account_prefs(user_id, is_favorite);

GRANT SELECT, INSERT, UPDATE, DELETE ON app_users TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON app_users TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_official_account_prefs TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_official_account_prefs TO service_role;
