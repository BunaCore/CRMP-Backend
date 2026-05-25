/**
 * repair-rubric-names.ts
 *
 * ONE-SHOT repair: renames the evaluation_rubrics row that was incorrectly
 * seeded as "Advisor" (PROJECT phase) to its correct name "Documentation".
 *
 * Run once on any environment that already has the old seed data:
 *   pnpm ts-node -r tsconfig-paths/register src/db/repair-rubric-names.ts
 *
 * Safe to re-run — uses an exact id + name match so it's a no-op if
 * the row was already corrected.
 *
 * ── Correct Scoring Matrix (total = 100 pts) ─────────────────────────────
 *  #  Name               Phase     Type        Max   Individual?
 *  1  Advisor            PROPOSAL  continuous   20   false
 *  2  Proposal Defence   PROPOSAL  continuous   15   false
 *  3  Documentation      PROJECT   continuous   20   false   ← fixed here
 *  4  Defence Individual PROJECT   continuous   15   true
 *  5  Defence Group      PROJECT   final        30   false
 *                                                   ─────
 *                                             TOTAL  100
 * ─────────────────────────────────────────────────────────────────────────
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { eq, and } from 'drizzle-orm';
import * as schema from './schema';

async function repairRubricNames() {
  console.log('🔧 Repairing evaluation rubric names...');

  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set');
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema });

  try {
    // Fix rubric #3: 'Advisor' (PROJECT) → 'Documentation' (PROJECT)
    const WRONG_RUBRIC_ID = '82c53578-0210-4133-9b25-f627f6ae2252';

    const result = await db
      .update(schema.evaluationRubrics)
      .set({ name: 'Documentation' })
      .where(
        and(
          eq(schema.evaluationRubrics.id, WRONG_RUBRIC_ID),
          eq(schema.evaluationRubrics.name, 'Advisor'), // only update if still wrong
        ),
      )
      .returning({ id: schema.evaluationRubrics.id, name: schema.evaluationRubrics.name });

    if (result.length > 0) {
      console.log('✅ Repaired rubric:', result[0]);
    } else {
      console.log('✅ Rubric already correct — no changes needed.');
    }

    // Verify final state
    const all = await db.select().from(schema.evaluationRubrics).orderBy(schema.evaluationRubrics.createdAt);
    console.log('\n📋 Current rubric state:');
    console.table(
      all.map((r) => ({
        name: r.name,
        phase: r.phase,
        type: r.type,
        maxPoints: r.maxPoints,
        isIndividual: r.isIndividual,
      })),
    );

    const total = all.reduce((sum, r) => sum + parseFloat(r.maxPoints ?? '0'), 0);
    console.log(`\n🧮 Total max points across all rubrics: ${total}/100`);
    if (total !== 100) {
      console.warn(`⚠️  Expected 100, got ${total}. Check your rubric data.`);
    }
  } catch (error) {
    console.error('❌ Repair failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

repairRubricNames();
