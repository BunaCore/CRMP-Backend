import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import 'dotenv/config';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);

  console.log('Adding missing columns to projects table...');
  const queries = [
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "is_public" boolean DEFAULT false NOT NULL;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "banner_url" text;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "public_file_url" text;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "published_at" timestamp;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "published_by" uuid;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "banner_file_id" uuid;`,
    `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "public_file_id" uuid;`
  ];

  for (const q of queries) {
    try {
      await db.execute(sql.raw(q));
      console.log(`Executed: ${q.substring(0, 50)}...`);
    } catch (e) {
      console.log(`Failed: ${q.substring(0, 50)}... Error: ${e.message}`);
    }
  }

  await pool.end();
}

main();
