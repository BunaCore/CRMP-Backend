/**
 * repair-rubric-dedup.ts
 *
 * ONE-SHOT deduplication: removes the extra 'Documentation' (PROJECT) row
 * that was created by a double-seed. Keeps only the canonical row with the
 * known fixed ID and deletes any other Documentation/PROJECT duplicate.
 *
 * Run once:
 *   pnpm ts-node -r tsconfig-paths/register src/db/repair-rubric-dedup.ts
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { eq, and, ne } from 'drizzle-orm';
import * as schema from './schema';

async function repairDedup() {
  console.log('🔧 Deduplicating evaluation rubrics...');

  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema });

  try {
    // The canonical IDs we want to keep
    const CANONICAL_IDS = [
      '2897fb5d-dfd5-49e9-bfb0-11b2757199a6', // Advisor (PROPOSAL)
      '52946fb0-b278-43e6-b9cb-8fe7706ecdde', // Proposal Defence (PROPOSAL)
      '82c53578-0210-4133-9b25-f627f6ae2252', // Documentation (PROJECT)
      '399e0be9-2279-4d1c-a79e-169bc0334c04', // Defence Individual (PROJECT)
      '32619a47-d652-404b-b98f-e4398a1186e8', // Defence Group (PROJECT)
    ];

    // Fetch all rows
    const all = await db.select().from(schema.evaluationRubrics);
    console.log(`Found ${all.length} rubric rows.`);

    // Find rows that are NOT in the canonical list
    const dupes = all.filter((r) => !CANONICAL_IDS.includes(r.id));

    if (dupes.length === 0) {
      console.log('✅ No duplicates found — rubrics are clean.');
    } else {
      console.log(`🗑️  Removing ${dupes.length} duplicate row(s):`);
      for (const dupe of dupes) {
        console.log(`   → id=${dupe.id}  name=${dupe.name}  phase=${dupe.phase}`);
        await db
          .delete(schema.evaluationRubrics)
          .where(eq(schema.evaluationRubrics.id, dupe.id));
      }
      console.log('✅ Duplicates removed.');
    }

    // Final verification
    const final = await db
      .select()
      .from(schema.evaluationRubrics)
      .orderBy(schema.evaluationRubrics.createdAt);

    console.log('\n📋 Final rubric state:');
    console.table(
      final.map((r) => ({
        name: r.name,
        phase: r.phase,
        type: r.type,
        maxPoints: r.maxPoints,
        isIndividual: r.isIndividual,
      })),
    );

    const total = final.reduce((sum, r) => sum + parseFloat(r.maxPoints ?? '0'), 0);
    console.log(`\n🧮 Total max points: ${total}/100`);
    if (total === 100 && final.length === 5) {
      console.log('🎉 Rubrics are correct! 5 rows, total = 100 pts.');
    } else {
      console.warn(`⚠️  Expected 5 rows summing to 100. Got ${final.length} rows summing to ${total}.`);
    }
  } catch (error) {
    console.error('❌ Dedup failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

repairDedup();
