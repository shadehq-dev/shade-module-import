import * as z from 'zod'

/*
 * Importing entries into one collection (SHADE decision 0005 point 15): a CSV or JSON file, checked row by row first
 * (the dry run), then saved as drafts by the plugin's job, as the team member who started it. And the other way: a
 * collection's entries as CSV in the same dialect, which goes back in.
 */

/** The largest file an import takes: 5 MB. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024
/** The most rows a file may have. */
export const IMPORT_MAX_ROWS = 5000
/** The largest request a check or a run takes: the file as text (5 MB, a little more once in JSON) and the form around it. */
export const IMPORT_BODY_LIMIT = 6 * 1024 * 1024

/** The columns that are no field: the entry to update, and the language of the row. */
export const IMPORT_ID_COLUMN = 'id'
export const IMPORT_LOCALE_COLUMN = 'locale'

/** A collection's slug, as SHADE names them. */
const Slug = z.string().min(1).max(100).regex(/^[a-z][a-z0-9-]*$/)

/**
 * What the screen sends: the collection, the file's name and its text (read in the browser as UTF-8), the language of
 * rows without a `locale` (none: the default language) and, for a run, whether to leave out the rows with errors.
 */
export const ImportInput = z.strictObject({
  collection: Slug,
  name: z.string().min(1).max(500),
  text: z.string(),
  locale: z.string().min(1).max(10).optional(),
  /** Run: leave out the rows the dry run found errors in, instead of refusing the file. */
  skipErrors: z.boolean().default(false)
})
export type ImportInput = z.input<typeof ImportInput>

/** What the screen shows of a collection: its names, and what the member may do with it here. */
export interface ImportTargetView {
  slug: string
  labels: { singular: string, plural: string }
  /** Create or update, in a collection with drafts that is not a single entry. */
  mayImport: boolean
  /** Read, in a collection that is not a single entry. */
  mayExport: boolean
}

/** The entries CSV: the collection, and the language of its text (none: the default language). */
export const ExportQuery = z.strictObject({
  collection: Slug,
  locale: z.string().min(1).max(10).optional()
})

/** One problem of a row: the field (`''` for the row as a whole) and why. */
export interface ImportIssue {
  field: string
  message: string
  key?: string
  params?: Record<string, string | number>
}

/** What the dry run found for one row: a new draft, a new version of an entry, or errors. */
export type ImportRowCheck
  = | { row: number, action: 'create', title: string | null }
    | { row: number, action: 'update', entry: { id: string, title: string | null }, title: string | null }
    | { row: number, action: 'error', issues: ImportIssue[] }

/** The dry run's answer. Nothing was written. */
export interface ImportCheck {
  rows: ImportRowCheck[]
  /** Columns that name no field the file can fill, with why (`unknown`, or `nested`: only through JSON). */
  ignoredColumns: { column: string, reason: 'unknown' | 'nested' }[]
  totals: { create: number, update: number, error: number }
}

export type ImportStatus = 'running' | 'done' | 'failed'

/** A row an import left out (the dry run's errors, skipped) or could not save (failed), with why. */
export interface ImportProblem {
  row: number
  outcome: 'skipped' | 'failed'
  issues: ImportIssue[]
}

/** An import as its result screen shows it. */
export interface ImportView {
  id: string
  collection: string
  /** The collection's plural name, for the screen. */
  collectionName: string
  fileName: string
  status: ImportStatus
  /** Rows to save, and how many are done. */
  total: number
  done: number
  created: number
  updated: number
  /** Saved without a change: the entry already held these values. */
  unchanged: number
  skipped: number
  failed: number
  problems: ImportProblem[]
  /** Why the whole import stopped (a failed status). */
  error: string | null
  createdBy: { id: string, name: string } | null
  createdAt: string
  finishedAt: string | null
}

/** A row problem from a validation issue whose path is under `data.`. */
export const importIssueOf = (issue: { path: string, message: string, key?: string, params?: Record<string, string | number> }): ImportIssue => ({
  field: issue.path.replace(/^data\.?/, ''),
  message: issue.message,
  ...(issue.key ? { key: issue.key } : {}),
  ...(issue.params ? { params: issue.params } : {})
})
