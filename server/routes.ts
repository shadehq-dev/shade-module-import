import type { ModuleRoute } from '@shadestack/module-sdk/server'
import { IMPORT_BODY_LIMIT } from '../shared/import.ts'
import { entriesCsv } from './export.ts'
import { checkImport, describeTarget, getImport, importProblemsCsv, startImport } from './import.ts'

/** A CSV file to download, with its name. */
const csvFile = (fileName: string, csv: string) => new Response(csv, {
  headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${fileName.replace(/[^\w.-]/g, '_')}"` }
})

/**
 * The module's routes, under `/api/packages/import`: team members signed in (`session`), with their own rights. Checking
 * and starting an import take the file's text, up to 5 MB, so they have a body limit of their own; starting one
 * needs the session cookie (SHADE's member run), never a token.
 */
export const routes: ModuleRoute[] = [
  {
    // What the screen shows of a collection (`?collection=<slug>`): its names, and what the member may do with it.
    method: 'GET',
    path: '/collection',
    handler: async (ctx, request) => describeTarget(ctx, request.query.collection)
  },
  {
    // The dry run: per row a new draft, an update of which entry, or what is wrong. Writes nothing.
    method: 'POST',
    path: '/check',
    bodyLimit: IMPORT_BODY_LIMIT,
    rateLimit: { limit: 30, windowMs: 60_000, key: 'ip' },
    handler: (ctx, request) => checkImport(ctx, request.body)
  },
  {
    // Starts the import (checked again), saved by the module's job; answers the import to follow.
    method: 'POST',
    path: '/imports',
    bodyLimit: IMPORT_BODY_LIMIT,
    rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' },
    handler: (ctx, request) => startImport(ctx, request.body)
  },
  {
    method: 'GET',
    path: '/imports/:id',
    handler: (ctx, request) => getImport(ctx, request.params.id ?? '')
  },
  {
    // The rows it skipped or could not save, with why, as CSV.
    method: 'GET',
    path: '/imports/:id/problems.csv',
    handler: async (ctx, request) => {
      const { collection, csv } = await importProblemsCsv(ctx, request.params.id ?? '')
      return csvFile(`${collection}-import-problems.csv`, csv)
    }
  },
  {
    // A collection's entries as CSV (`?collection=<slug>&locale=<code>`), which goes back in through an import.
    method: 'GET',
    path: '/export.csv',
    rateLimit: { limit: 30, windowMs: 60_000, key: 'ip' },
    handler: async (ctx, request) => {
      const { fileName, csv } = await entriesCsv(ctx, request.query)
      return csvFile(fileName, csv)
    }
  }
]
