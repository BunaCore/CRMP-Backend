import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import 'dotenv/config';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);

  console.log('Adding user_program column...');
  try {
    await db.execute(sql`CREATE TYPE "public"."user_program" AS ENUM('UG', 'PG');`);
  } catch (e) {
    console.log('Type user_program might already exist.');
  }

  try {
    await db.execute(sql`ALTER TABLE "users" ADD COLUMN "user_program" "user_program";`);
    console.log('Column added successfully.');
  } catch (e) {
    console.log('Column user_program might already exist or error:', e.message);
  }

  await pool.end();
}

main();
