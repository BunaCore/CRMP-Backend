import {
  pgTable,
  uuid,
  varchar,
  numeric,
  timestamp,
  pgEnum,
  uniqueIndex,
  boolean,
} from 'drizzle-orm/pg-core';
import { proposals } from './proposals';
import { projects } from './project';
import { users } from './user';

export const evaluationPhaseEnum = pgEnum('evaluation_phase', [
  'PROPOSAL',
  'PROJECT',
]);
export const evaluationTypeEnum = pgEnum('evaluation_type', [
  'continuous',
  'final',
]);

export const evaluationRubrics = pgTable('evaluation_rubrics', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(), // e.g., 'Advisor', 'Proposal Defence'
  phase: evaluationPhaseEnum('phase').default('PROPOSAL'),
  type: evaluationTypeEnum('type').default('continuous'),
  maxPoints: numeric('max_points', { precision: 5, scale: 2 }).notNull(),
  isIndividual: boolean('is_individual').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});

export const evaluationScores = pgTable(
  'evaluation_scores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rubricId: uuid('rubric_id')
      .notNull()
      .references(() => evaluationRubrics.id, { onDelete: 'cascade' }),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => proposals.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.projectId, {
      onDelete: 'cascade',
    }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    evaluatorId: uuid('evaluator_id')
      .notNull()
      .references(() => users.id),
    score: numeric('score', { precision: 5, scale: 2 }).notNull(),
    feedback: varchar('feedback', { length: 1000 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => {
    return {
      // Prevents multiple scores for the same student on the same rubric in a single proposal.
      // Any evaluator can update this score.
      idx_unique_score: uniqueIndex('idx_eval_score_unique').on(
        table.rubricId,
        table.proposalId,
        table.studentId,
      ),
    };
  },
);

// ── Evaluation Rubric Reference (total = 100 pts) ──────────────────────────
// #  Table: evaluation_rubrics
// 1  Advisor            → Phase: PROPOSAL  | Type: continuous | Max: 20 | Individual: false
// 2  Proposal Defence   → Phase: PROPOSAL  | Type: continuous | Max: 15 | Individual: false
// 3  Documentation      → Phase: PROJECT   | Type: continuous | Max: 20 | Individual: false
// 4  Defence Individual → Phase: PROJECT   | Type: continuous | Max: 15 | Individual: true
// 5  Defence Group      → Phase: PROJECT   | Type: final      | Max: 30 | Individual: false
//                                                                         ────
//                                                                   TOTAL  100
// ────────────────────────────────────────────────────────────────────────────
//
// Table 2: evaluation_scores (The Results)
// rubric_id    → which rubric row is being scored
// proposal_id  → always filled (the proposal under evaluation)
// project_id   → null during PROPOSAL phase; populated after master approval
// student_id   → the specific PI/MEMBER receiving these points
// evaluator_id → the instructor/advisor awarding the points
// score        → raw points within the rubric cap (e.g. 13.32)
