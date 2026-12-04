import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { teamMemberReference } from '@shadestack/module-sdk/server'
import type { ImportProblem } from '../shared/import.ts'
import type { ImportFileRow } from './file.ts'

/**
 * Imports of entries into one collection (SHADE decision 0008 point 15): the rows a team member's import still has to
 * save, how far it got and what it did. The module's job saves its rows a batch at a time, as that team member (SHADE's
 * member run, decision 0010 point 11). The rows to save are cleared when it ends; what was skipped or failed stays,
 * for the result screen and the CSV of those rows, until retention deletes the import.
 */
export const importRuns = pgTable('import_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The collection's slug. */
  collection: text('collection').notNull(),
  fileName: text('file_name').notNull(),
  format: text('format').notNull(),
  /** The language of rows without a `locale` cell; null: the default language. */
  locale: text('locale'),
  /** The file's columns in its order, for the CSV of the rows that were skipped or failed. */
  columns: jsonb('columns').$type<string[]>().notNull(),
  /** The rows to save, as the file has them; emptied when the import ends. */
  rows: jsonb('rows').$type<ImportFileRow[]>().notNull(),
  /** How many rows there were to save, and how many are done (the next row to save is `rows[done]`). */
  total: integer('total').notNull(),
  done: integer('done').notNull().default(0),
  /** Batches done: a queued batch for another number is stale and skipped. */
  batches: integer('batches').notNull().default(0),
  created: integer('created').notNull().default(0),
  updated: integer('updated').notNull().default(0),
  unchanged: integer('unchanged').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  /** The rows left out at the start (`skipped`) and those that could not be saved (`failed`), with their values and why. */
  problems: jsonb('problems').$type<(ImportProblem & { values: Record<string, unknown> })[]>().notNull().default(sql`'[]'::jsonb`),
  /** `running`, `done`, or `failed` (the job gave up; `error` says why). */
  status: text('status').notNull().default('running'),
  error: text('error'),
  /** When a batch took the import: another try waits until this is old (a batch that stopped). */
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  /** SHADE's member run the rows are saved under (`startMemberRun`); ended with the import. */
  memberRun: uuid('member_run').notNull(),
  createdBy: teamMemberReference('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true })
}, t => [
  check('import_runs_status_check', sql`${t.status} in ('running', 'done', 'failed')`),
  index('import_runs_collection_idx').on(t.collection, t.createdAt)
])
