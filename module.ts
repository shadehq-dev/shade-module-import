import { lt } from 'drizzle-orm'
import { defineModule } from '@shadestack/module-sdk/server'
import { giveUpBatch, runBatch, type BatchJob } from './server/import.ts'
import { importRuns } from './server/imports.sql.ts'
import { routes } from './server/routes.ts'

export * from './shared/import.ts'

/**
 * Import and export: a team member imports a CSV or JSON file into one collection, each row a new draft or a new draft
 * version of the entry it names, checked row by row first and saved by a job as that member (SHADE decision 0008
 * point 15; decision 0010 point 11 for the member run). And the other way: a collection's entries as CSV, in the dialect
 * the import reads. Moved out of SHADE's core in batch E5 (decision 0002: entry import and export are modules). The
 * instance's own export and import stay in core.
 */
export default defineModule({
  name: 'import',
  version: '0.1.0',
  shade: '^0.1.0-next.0',
  description: 'Imports a CSV or JSON file into a collection as drafts, after a check of every row, and exports a collection as CSV.',

  // What it may do (SHADE decision 0011): its admin routes, and its job that saves an import's rows a batch at a time.
  // The job's data is only the import's id and batch number: the rows wait in its own table.
  capabilities: {
    http: {},
    queue: { queues: { batch: { retries: 5, backoffMs: 30_000, concurrency: 1, timeoutMs: 55_000 } }, data: { purpose: 'import.privacy.batches', personal: 'none' } }
  },

  db: {
    tables: { importRuns },
    migrationsFolder: 'migrations'
  },

  server: { routes },

  jobs: [{
    name: 'batch',
    run: (ctx, data: BatchJob, { signal }) => runBatch(ctx, data, signal),
    giveUp: (ctx, data: BatchJob, error) => giveUpBatch(ctx, data, error)
  }],

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/modules/import/collection', name: 'import-collection', file: 'admin/CollectionPage.vue' },
      { path: '/modules/import/result', name: 'import-result', file: 'admin/ResultPage.vue' }
    ],
    // On every collection's list: its import and its CSV (the page shows what the member may do).
    listActions: [
      { label: 'import.listAction', icon: 'i-lucide-file-up', to: '/modules/import/collection' }
    ]
  },

  // A finished import, with the rows it skipped or could not save (what was in the file) and who started it, goes 30
  // days after it ended (SHADE decision 0017). One still running stays.
  retention: [
    {
      key: 'imports',
      label: 'import.retention.imports',
      help: 'import.retention.importsHelp',
      defaultDays: 30,
      minDays: 1,
      purge: async (db, before) => (await db.delete(importRuns).where(lt(importRuns.finishedAt, before)).returning({ id: importRuns.id })).length
    }
  ]
})
