import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import * as schema from './schema';

async function seedRubric() {
  console.log('🌱 Starting Evaluation Rubric Seed...');

  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set in environment variables');
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  const db = drizzle(pool, { schema });

  try {
    // ── Scoring Matrix (total = 100 pts) ────────────────────────────────────
    // #  Name               Phase     Type        Max   Individual?
    // 1  Advisor            PROPOSAL  continuous   20   false
    // 2  Proposal Defence   PROPOSAL  continuous   15   false
    // 3  Documentation      PROJECT   continuous   20   false
    // 4  Defence Individual PROJECT   continuous   15   true
    // 5  Defence Group      PROJECT   final        30   false
    //                                           ────
    //                                     TOTAL 100
    // ────────────────────────────────────────────────────────────────────────
    const rubrics = [
      {
        id: '2897fb5d-dfd5-49e9-bfb0-11b2757199a6',
        name: 'Advisor',
        phase: 'PROPOSAL' as const,
        type: 'continuous' as const,
        maxPoints: '20.00',
        isIndividual: false,
      },
      {
        id: '52946fb0-b278-43e6-b9cb-8fe7706ecdde',
        name: 'Proposal Defence',
        phase: 'PROPOSAL' as const,
        type: 'continuous' as const,
        maxPoints: '15.00',
        isIndividual: false,
      },
      {
        id: '82c53578-0210-4133-9b25-f627f6ae2252',
        name: 'Documentation',          // ← was incorrectly named 'Advisor'
        phase: 'PROJECT' as const,
        type: 'continuous' as const,
        maxPoints: '20.00',
        isIndividual: false,
      },
      {
        id: '399e0be9-2279-4d1c-a79e-169bc0334c04',
        name: 'Defence Individual',
        phase: 'PROJECT' as const,
        type: 'continuous' as const,
        maxPoints: '15.00',
        isIndividual: true,
      },
      {
        id: '32619a47-d652-404b-b98f-e4398a1186e8',
        name: 'Defence Group',
        phase: 'PROJECT' as const,
        type: 'final' as const,
        maxPoints: '30.00',
        isIndividual: false,
      },
    ];

    await db
      .insert(schema.evaluationRubrics)
      .values(rubrics)
      .onConflictDoUpdate({
        target: schema.evaluationRubrics.id, // conflict on primary key
        set: {
          name: sql`excluded.name`,
          phase: sql`excluded.phase`,
          type: sql`excluded.type`,
          maxPoints: sql`excluded.max_points`,
          isIndividual: sql`excluded.is_individual`,
        },
      });


    console.log('✅ Evaluation Rubric Seeded Successfully!');
    console.log(rubrics);
  } catch (error) {
    console.error('❌ Failed to seed rubrics', error);
  } finally {
    process.exit(0);
  }
}

seedRubric();
