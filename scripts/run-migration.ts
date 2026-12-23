import { Pool } from 'pg';
import * as fs from 'fs';
import * as path from 'path';

async function runMigration() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    const sqlFile = path.join(__dirname, '../sql/add_monitor_fields.sql');
    const sql = fs.readFileSync(sqlFile, 'utf8');
    
    console.log('Running migration: add_monitor_fields.sql');
    await pool.query(sql);
    console.log('Migration completed successfully!');
    
  } catch (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runMigration();
