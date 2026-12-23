if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

async function runMigration() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL
  });

  try {
    const sqlFile = path.join(__dirname, 'supabase/migrations/007_update_official_accounts_function.sql');
    const sql = fs.readFileSync(sqlFile, 'utf8');

    console.log('执行迁移文件: 007_update_official_accounts_function.sql');
    
    const client = await pool.connect();
    await client.query(sql);
    client.release();

    console.log('✅ 迁移成功！');
  } catch (error) {
    console.error('❌ 迁移失败:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runMigration();
