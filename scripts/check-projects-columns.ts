import { Pool } from 'pg';
import 'dotenv/config';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const res = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'projects'");
  console.log('Columns in projects table:', res.rows.map(r => r.column_name));
  await pool.end();
}

main();
