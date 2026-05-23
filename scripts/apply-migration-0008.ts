import { Pool } from 'pg';
import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  
  const migrationPath = path.join(process.cwd(), 'drizzle', '0008_yummy_the_fury.sql');
  const sqlContent = fs.readFileSync(migrationPath, 'utf8');

  console.log('Applying migration 0008_yummy_the_fury.sql...');
  
  // Split by statement-breakpoint
  const statements = sqlContent.split('--> statement-breakpoint');

  for (let statement of statements) {
    statement = statement.trim();
    if (!statement) continue;
    
    try {
      await pool.query(statement);
      console.log('Executed statement successfully.');
    } catch (e) {
      console.log('Statement failed (maybe already exists):', statement.substring(0, 50), '... Error:', e.message);
    }
  }

  await pool.end();
}

main();
