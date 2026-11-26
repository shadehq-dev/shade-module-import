import '../shared/actions.ts'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import {
  actAsTeamMember,
  assertCan,
  can,
  checkEntryWrite,
  createEntry,
  csvCell,
  endMemberRun,
  enqueueJob,
  entryTitle,
  fieldFromText,
  findEntriesBySlug,
  forbidden,
  getEntry,
  getEntryText,
  inTransaction,
  isShadeError,
  mediaIdsByFilename,
  normalizeUuid,
  parseInput,
  notFound,
  QueueHandBack,
  readSiteSettings,
  recordAudit,
  roomForEntries,
  saveEntry,
  startMemberRun,
  teamMemberIdOf,
  teamMemberNames,
  toIso,
  toIsoOrNull,
  trashedEntryIds,
  validation,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { getCollection, isTranslatable, type CollectionConfig, type FieldDescriptor } from '@shadestack/plugin-sdk/shared'
import {
  IMPORT_ID_COLUMN,
  IMPORT_LOCALE_COLUMN,
  ImportInput,
  importIssueOf,
  type ImportCheck,
  type ImportIssue,
  type ImportProblem,
  type ImportRowCheck,
  type ImportTargetView,
  type ImportView
} from '../shared/import.ts'
import { readImportFile, type ImportFile, type ImportFileRow } from './file.ts'
import { importRuns } from './imports.sql.ts'

/*
 * Importing entries into one collection (SHADE decision 0008 point 15). A file's rows become new drafts, or new draft
 * versions of the entries they name (by `id`, else by the collection's slug field); nothing is published or deleted.
 *
 * - The dry run (`checkImport`) reads the file, maps its columns to the collection's top-level fields by name, looks
 *   up relations and media given by slug or file name, finds the entry each row updates, and checks every row as the
 *   save would (`checkEntryWrite`: the permission, the data, the field rules of the member's role, save checks,
 *   references, unique values), plus what only a whole file can break: a unique value twice in it, and the entries
 *   limit for its new entries. Nothing is written.
 * - The run (`startImport`) checks again, keeps the rows to save on an `import_runs` row, starts SHADE's member run for
 *   the team member (decision 0010 point 11) and queues the first batch. Each batch (`runBatch`, the job `batch`) saves
 *   its rows one by one through `createEntry` and `saveEntry`, as that member with their role as it is at each row:
 *   permissions, field rules, versions and the audit log are a save's. A row that fails is recorded with why and the
 *   import goes on. A member no longer active stops it.
 * - A batch takes the import by a claim (`claimed_at`), not a lock: each row's save commits on its own and its
 *   progress right after, so a worker that stops loses at most the row between the two (saved again on the next try:
 *   an update saves nothing new; a create could be made twice).
 * - Its own batching, not SHADE's data migrations: those are registered in code and run once per release, not started
 *   by a member with a file (decision 0008 point 15.4).
 */

/** Rows a batch saves. */
export const IMPORT_BATCH = 100
/** A claim older than this was a batch that stopped: the next try takes the import again. Above the job's time limit. */
export const IMPORT_CLAIM_MS = 2 * 60_000
/** How long a try that finds the import claimed waits before it looks again. */
const HAND_BACK_MS = 15_000

/** The `batch` job: the import and the batch it is for. */
export interface BatchJob {
  id: string
  batches: number
}

type Data = Record<string, unknown>

/** The collection an import goes into: its config and its top-level fields. */
interface Target {
  slug: string
  config: CollectionConfig
  fields: readonly FieldDescriptor[]
}

const plural = (target: Target) => target.config.labels.plural.toLowerCase()
const singular = (target: Target) => target.config.labels.singular.toLowerCase()

// ─── mapping ──────────────────────────────────────────────────────────────────────────────────────

/** How a file's columns map to the collection: fields by column, and the columns it can't fill. */
interface Columns {
  fields: [string, FieldDescriptor][]
  ignored: ImportCheck['ignoredColumns']
}

function columnsOf(target: Target, file: Pick<ImportFile, 'format' | 'columns'>): Columns {
  const fields: Columns['fields'] = []
  const ignored: Columns['ignored'] = []
  for (const name of file.columns) {
    if (name === IMPORT_ID_COLUMN || name === IMPORT_LOCALE_COLUMN) continue
    const field = target.fields.find(candidate => candidate.name === name)
    if (!field) ignored.push({ column: name, reason: 'unknown' })
    // CSV takes the fields one cell can hold; groups, lists, rich text and links come through JSON.
    else if (file.format === 'csv' && !fieldFromText(field)) ignored.push({ column: name, reason: 'nested' })
    else fields.push([name, field])
  }
  return { fields, ignored }
}

/** A row on its way to a save: its language (none: the default), the entry it names, its values, and what is wrong. */
export interface Planned {
  row: number
  values: Record<string, unknown>
  locale: string | undefined
  /** The entry it updates, once found; null: a new entry. */
  target: { id: string, title: string | null } | null
  data: Data
  issues: ImportIssue[]
}

const issue = (field: string, key: string, message: string, params?: Record<string, string | number>): ImportIssue =>
  ({ field, message, key: `import.errors.${key}`, ...(params ? { params } : {}) })

interface Languages {
  default: string
  codes: Set<string>
}

/** What the file names as the row's entry (`id`) and language (`locale`), and its values by field. */
function planRow(columns: Columns, format: ImportFile['format'], fileRow: ImportFileRow, languages: Languages, chosen: string | undefined): Planned & { id: string | null } {
  const { values } = fileRow
  const issues: ImportIssue[] = []
  const cellText = (value: unknown) => (typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : null)
  const idText = cellText(values[IMPORT_ID_COLUMN])
  if (idText === null) issues.push(issue(IMPORT_ID_COLUMN, 'idText', 'An id is text'))
  const localeText = cellText(values[IMPORT_LOCALE_COLUMN])
  const locale = localeText || chosen || languages.default
  if (!languages.codes.has(locale)) issues.push(issue(IMPORT_LOCALE_COLUMN, 'unknownLanguage', `"${String(locale)}" is not one of the site's languages`, { language: String(locale) }))
  const data: Data = {}
  for (const [name, field] of columns.fields) {
    if (!(name in values)) continue
    const value = values[name]
    data[field.name] = format === 'csv'
      ? (value === '' ? null : fieldFromText(field)!(String(value)))
      : value
  }
  return { row: fileRow.row, values, locale: locale === languages.default ? undefined : locale, id: idText || null, target: null, data, issues }
}

/** Entries found by slug in a collection the member may not read are not found. */
async function bySlug(ctx: ServiceContext, slug: string, slugs: string[], locale?: string): Promise<Map<string, string[]>> {
  try {
    return await findEntriesBySlug(ctx, slug, slugs, locale ? { locale } : {})
  } catch (error) {
    if (isShadeError(error) && error.code === 'FORBIDDEN') return new Map()
    throw error
  }
}

/**
 * Relations and media given by slug or file name (top-level fields), looked up: a relation by its collection's slug
 * field, a file by its name in the library. One that is not found, or found more than once, is the row's issue.
 */
async function resolveReferences(ctx: ServiceContext, target: Target, rows: Planned[]): Promise<void> {
  for (const field of target.fields) {
    if (field.kind === 'relation') {
      const to = getCollection(field.to)
      const named = (value: unknown): value is string => typeof value === 'string' && value !== '' && !normalizeUuid(value)
      const wanted = rows.flatMap(row => [row.data[field.name]].flat().filter(named))
      if (!to?.slugField || !wanted.length) continue
      const found = await bySlug(ctx, field.to, wanted)
      const item = to.labels.singular.toLowerCase()
      for (const row of rows) {
        const lookUp = (value: unknown) => {
          if (!named(value)) return value
          const ids = found.get(value) ?? []
          if (ids.length > 1) row.issues.push(issue(field.name, 'entryAmbiguous', `Several ${item} entries have the slug "${value}": give its id`, { item, value }))
          if (!ids.length) row.issues.push(issue(field.name, 'entryNotFound', `No ${item} has the slug "${value}"`, { item, value }))
          return ids[0] ?? value
        }
        const value = row.data[field.name]
        if (value === undefined || value === null) continue
        row.data[field.name] = Array.isArray(value) ? value.map(lookUp) : lookUp(value)
      }
    } else if (field.kind === 'image' || field.kind === 'file') {
      // A JSON value may be the id or the file name itself.
      const nameOf = (value: unknown) => {
        const id = typeof value === 'string' ? value : value && typeof value === 'object' ? (value as { mediaId?: unknown }).mediaId : undefined
        return typeof id === 'string' && id !== '' && !normalizeUuid(id) ? id : null
      }
      for (const row of rows) if (typeof row.data[field.name] === 'string') row.data[field.name] = { mediaId: row.data[field.name] }
      const wanted = rows.map(row => nameOf(row.data[field.name])).filter((name): name is string => name !== null)
      if (!wanted.length) continue
      const byName = await mediaIdsByFilename(ctx.db, wanted)
      for (const row of rows) {
        const name = nameOf(row.data[field.name])
        if (name === null) continue
        const ids = byName.get(name) ?? []
        if (ids.length > 1) row.issues.push(issue(field.name, 'fileAmbiguous', `Several files are named "${name}": give its id`, { value: name }))
        else if (!ids.length) row.issues.push(issue(field.name, 'fileNotFound', `No file named "${name}" in the media library`, { value: name }))
        else row.data[field.name] = { ...(row.data[field.name] as object), mediaId: ids[0] }
      }
    }
  }
}

/** The entry `id` with its title, or null when there is none (the member's read of it decides). */
async function entryOf(ctx: ServiceContext, target: Target, id: string): Promise<{ id: string, title: string | null } | null> {
  try {
    const entry = await getEntry(ctx, target.slug, id)
    return { id, title: entryTitle(target.slug, entry.data) || null }
  } catch (error) {
    if (isShadeError(error) && error.code === 'NOT_FOUND') return null
    throw error
  }
}

/**
 * The entry each row updates: the one its `id` names (an id that is no entry, or one in the trash, is the row's issue),
 * else the one whose slug (in the row's language, else the default language's) is the row's slug, which then stays
 * as it is. A row in another language must find one: it is that entry's text.
 */
async function matchRows(ctx: ServiceContext, target: Target, rows: (Planned & { id: string | null })[]): Promise<void> {
  const item = singular(target)
  const byId = rows.filter(row => row.id !== null)
  const ids = [...new Set(byId.map(row => normalizeUuid(row.id!)).filter((id): id is string => id !== null))]
  const trashed = await trashedEntryIds(ctx.db, target.slug, ids)
  const found = new Map<string, { id: string, title: string | null }>()
  for (const id of ids) {
    if (trashed.has(id)) continue
    const entry = await entryOf(ctx, target, id)
    if (entry) found.set(id, entry)
  }
  for (const row of byId) {
    const id = normalizeUuid(row.id!)
    if (id && trashed.has(id)) row.issues.push(issue(IMPORT_ID_COLUMN, 'inTrash', `This ${item} is in the trash: restore it first`, { item }))
    else if (!id || !found.has(id)) row.issues.push(issue(IMPORT_ID_COLUMN, 'idNotFound', `No ${item} with this id`, { item }))
    else row.target = found.get(id)!
  }

  const slugField = target.config.slugField
  const named = slugField ? rows.filter(row => row.id === null && typeof row.data[slugField] === 'string' && row.data[slugField] !== '') : []
  if (slugField && named.length) {
    // One look per language the rows are in: a language's slugs first, then the default language's.
    const byLocale = new Map<string | undefined, Map<string, string[]>>()
    for (const locale of new Set(named.map(row => row.locale))) {
      byLocale.set(locale, await bySlug(ctx, target.slug, named.filter(row => row.locale === locale).map(row => row.data[slugField] as string), locale))
    }
    for (const row of named) {
      const slug = row.data[slugField] as string
      const candidates = byLocale.get(row.locale)?.get(slug) ?? []
      if (candidates.length > 1) {
        row.issues.push(issue(slugField, 'slugAmbiguous', `Several ${item} entries have the slug "${slug}": give the id`, { item, value: slug }))
        continue
      }
      if (!candidates.length) continue
      const entry = await entryOf(ctx, target, candidates[0]!)
      if (!entry) continue
      row.target = entry
      // The slug found the entry: it stays as it is.
      row.data = Object.fromEntries(Object.entries(row.data).filter(([name]) => name !== slugField))
    }
  }
  for (const row of rows) {
    if (row.locale && !row.target && !row.issues.length) row.issues.push(issue('', 'languageNeedsEntry', 'A row in another language is the text of an entry: give its id or slug'))
  }
}

/**
 * What a row's save sends: a new entry's data as the row has it; an update's, the entry's stored data (as the member
 * sees it) with the row's values over it, or in another language that language's stored text with the row's over it
 * (only fields with text per language). With the entry's latest version, for the save's check that nobody saved since.
 */
async function writeInput(ctx: ServiceContext, target: Target, row: Planned): Promise<{ data: Data, baseVersionId: string | null } | null> {
  if (!row.target) return { data: row.data, baseVersionId: null }
  let entry
  try {
    entry = await getEntry(ctx, target.slug, row.target.id)
  } catch (error) {
    if (isShadeError(error) && error.code === 'NOT_FOUND') return null
    throw error
  }
  const baseVersionId = entry.meta.latestVersionId ?? null
  if (!row.locale) return { data: { ...entry.data, ...row.data }, baseVersionId }
  for (const name of Object.keys(row.data)) {
    const field = target.fields.find(candidate => candidate.name === name)!
    if (!isTranslatable(field)) row.issues.push(issue(name, 'notTranslatable', 'This field has no text per language: import it in the default language', { field: field.label }))
  }
  return { data: { ...await getEntryText(ctx, target.slug, row.target.id, row.locale), ...row.data }, baseVersionId }
}

/** A refused check or save as a row's issues. */
function issuesOf(error: unknown): ImportIssue[] {
  if (!isShadeError(error)) throw error
  if (error.issues?.length) return error.issues.map(importIssueOf)
  return [{ field: '', message: error.message, ...(error.key ? { key: error.key } : {}), ...(error.params ? { params: error.params } : {}) }]
}

// ─── the dry run ──────────────────────────────────────────────────────────────────────────────────

/** The collection an import may go into, and what the member may do there: read it, and create or update its entries. */
function importTarget(ctx: ServiceContext, slug: string): { target: Target, mayCreate: boolean, mayUpdate: boolean } {
  const config = getCollection(slug)
  if (!config) throw notFound({ key: 'import.errors.collectionNotFound' }, 'Collection not found')
  const target: Target = { slug, config, fields: config.fields }
  assertCan(ctx.actor, `collections.${slug}.read`)
  const mayCreate = can(ctx.actor, `collections.${slug}.create`)
  const mayUpdate = can(ctx.actor, `collections.${slug}.update`)
  if (!mayCreate && !mayUpdate) throw forbidden({ key: 'import.errors.forbidden', params: { items: plural(target) } }, `Your role may not create or change ${plural(target)}`)
  if (config.singleton) throw validation({ key: 'import.errors.singleton', params: { item: config.labels.singular } }, `${config.labels.singular} is a single entry: there is nothing to import into`)
  // Saved entries of a collection without drafts are live at once: an import publishes nothing.
  if (config.drafts === false) throw validation({ key: 'import.errors.noDrafts', params: { items: config.labels.plural } }, `${config.labels.plural} have no drafts: every save is live at once, so they can't be imported`)
  return { target, mayCreate, mayUpdate }
}

async function languagesOf(ctx: ServiceContext): Promise<Languages> {
  const { languages } = await readSiteSettings(ctx.db)
  return { default: languages.default, codes: new Set([languages.default, ...languages.others.map(other => other.code)]) }
}

/** The rows of a file planned, their references looked up and their entries found: what both the dry run and a batch do. */
async function prepareRows(ctx: ServiceContext, target: Target, columns: Columns, format: ImportFile['format'], rows: ImportFileRow[], chosen: string | undefined): Promise<Planned[]> {
  const languages = await languagesOf(ctx)
  const planned = rows.map(row => planRow(columns, format, row, languages, chosen))
  await resolveReferences(ctx, target, planned)
  await matchRows(ctx, target, planned)
  return planned
}

/** Every row of `file` checked as its save would be, plus a unique value twice in the file and the entries limit. */
async function checkRows(ctx: ServiceContext, slug: string, file: ImportFile, chosen: string | undefined): Promise<ImportCheck> {
  const { target, mayCreate, mayUpdate } = importTarget(ctx, slug)
  if (chosen !== undefined && !(await languagesOf(ctx)).codes.has(chosen)) {
    throw validation({ key: 'import.errors.unknownLanguage', params: { language: chosen } }, `"${chosen}" is not one of the site's languages`)
  }
  const columns = columnsOf(target, file)
  const planned = await prepareRows(ctx, target, columns, file.format, file.rows, chosen)
  const items = plural(target)
  const seen = new Map<string, { row: number, entry: string | null }>()
  const results: ImportRowCheck[] = []
  const creates: Planned[] = []
  for (const row of planned) {
    if (!row.issues.length && (row.target ? !mayUpdate : !mayCreate)) {
      row.issues.push(row.target
        ? issue('', 'mayNotUpdate', `Your role may not change ${items}`, { items })
        : issue('', 'mayNotCreate', `Your role may not create ${items}`, { items }))
    }
    let title: string | null = null
    if (!row.issues.length) {
      const input = await writeInput(ctx, target, row)
      if (!input) row.issues.push(issue(IMPORT_ID_COLUMN, 'entryGone', 'This entry no longer exists'))
      else if (!row.issues.length) {
        try {
          const data = await checkEntryWrite(ctx, slug, row.target?.id ?? null, { data: input.data, ...(row.locale ? { locale: row.locale } : {}) })
          title = row.locale ? row.target?.title ?? null : entryTitle(slug, data) || null
          // A unique value twice in the file: the second would be refused once the first is saved.
          for (const field of target.fields) {
            const value = data[field.name]
            if (!field.unique || row.locale || value === null || value === undefined || value === '') continue
            const key = `${field.name}\u0000${String(value)}`
            const first = seen.get(key)
            // Rows that update the same entry may each keep its value.
            if (first && first.entry !== null && first.entry === row.target?.id) continue
            if (first) row.issues.push(issue(field.name, 'uniqueInFile', `Row ${first.row} of the file already has this ${field.label.toLowerCase()}`, { row: first.row, field: field.label.toLowerCase() }))
            else seen.set(key, { row: row.row, entry: row.target?.id ?? null })
          }
        } catch (error) {
          row.issues.push(...issuesOf(error))
        }
      }
    }
    if (!row.issues.length && !row.target) creates.push(row)
    results.push(row.issues.length
      ? { row: row.row, action: 'error', issues: row.issues }
      : row.target
        ? { row: row.row, action: 'update', entry: row.target, title }
        : { row: row.row, action: 'create', title })
  }
  await limitCreates(ctx, creates, results)
  const totals = { create: 0, update: 0, error: 0 }
  for (const result of results) totals[result.action]++
  return { rows: results, ignoredColumns: columns.ignored, totals }
}

/**
 * The entries limit (SHADE decision 0004 point 15) for the file's new entries: those past the room left, and all of
 * them when the database is full for the team, are errors. Counted as the save counts them, one at a time.
 */
async function limitCreates(ctx: ServiceContext, creates: Planned[], results: ImportRowCheck[]): Promise<void> {
  const { room, refusal } = await roomForEntries(ctx, creates.length)
  if (!refusal) return
  const refused = issuesOf(refusal)[0]!
  for (const row of creates.slice(room)) {
    const index = results.findIndex(result => result.row === row.row)
    results[index] = { row: row.row, action: 'error', issues: [refused] }
  }
}

/**
 * The dry run of importing a file into a collection (SHADE decision 0008 point 15): per row a new draft, a new version
 * of which entry, or what is wrong. Writes nothing. Permission: read, and create or update (per row: a new entry needs
 * create, an update update). VALIDATION for a file it can't read, a singleton or a collection without drafts.
 */
export async function checkImport(ctx: ServiceContext, input: unknown): Promise<ImportCheck> {
  const { collection, name, text, locale } = parseInput(ImportInput, input)
  importTarget(ctx, collection)
  return checkRows(ctx, collection, readImportFile(name, text), locale)
}

/** What the screen shows of collection `slug` (`ImportTargetView`). Permission: read. NOT_FOUND. */
export function describeTarget(ctx: ServiceContext, slug: unknown): ImportTargetView {
  const config = typeof slug === 'string' ? getCollection(slug) : undefined
  if (!config || typeof slug !== 'string') throw notFound({ key: 'import.errors.collectionNotFound' }, 'Collection not found')
  assertCan(ctx.actor, `collections.${slug}.read`)
  const list = !config.singleton
  return {
    slug,
    labels: { singular: config.labels.singular, plural: config.labels.plural },
    mayImport: list && config.drafts !== false && (can(ctx.actor, `collections.${slug}.create`) || can(ctx.actor, `collections.${slug}.update`)),
    mayExport: list
  }
}

// ─── the run ──────────────────────────────────────────────────────────────────────────────────────

type ImportRecord = typeof importRuns.$inferSelect

/**
 * Starts importing a file: checks it again as the dry run does, then keeps the rows to save, starts the member run
 * they are saved under, and queues the first batch. Only in a session route, for the team member signed in there
 * (FORBIDDEN otherwise). Refused (VALIDATION) while rows have errors, unless `skipErrors`, which leaves them out
 * (skipped, with why). Audited as `import.start`; each row's save is audited as a save.
 */
export async function startImport(ctx: ServiceContext, input: unknown): Promise<ImportView> {
  const { collection, name, text, locale, skipErrors } = parseInput(ImportInput, input)
  const { target } = importTarget(ctx, collection)
  const file = readImportFile(name, text)
  const check = await checkRows(ctx, collection, file, locale)
  const errors = check.rows.filter(row => row.action === 'error')
  if (errors.length && !skipErrors) throw validation({ key: 'import.errors.rowsWithErrors', params: { count: errors.length } }, `Rows with errors: ${errors.length}. Correct them, or skip them.`)
  const failing = new Map(errors.map(row => [row.row, row]))
  const rows = file.rows.filter(row => !failing.has(row.row))
  if (!rows.length) throw validation({ key: 'import.errors.nothingToImport' }, 'No row can be imported')
  const problems = file.rows.filter(row => failing.has(row.row)).map(row => ({ row: row.row, outcome: 'skipped' as const, issues: (failing.get(row.row) as Extract<ImportRowCheck, { action: 'error' }>).issues, values: row.values }))
  const fileName = name.slice(0, 200)
  const record = await inTransaction(ctx, async (tx) => {
    const memberRun = await startMemberRun(tx)
    const [created] = await tx.db.insert(importRuns).values({
      collection,
      fileName,
      format: file.format,
      locale: locale ?? null,
      columns: file.columns,
      rows,
      total: rows.length,
      skipped: problems.length,
      problems,
      memberRun,
      createdBy: teamMemberIdOf(ctx)
    }).returning()
    await enqueueJob<BatchJob>(tx, 'batch', { id: created!.id, batches: 0 }, { key: `import:${created!.id}` })
    await recordAudit(tx.db, tx, {
      action: 'import.start',
      targetType: 'import-run',
      targetId: created!.id,
      summary: `Started importing ${rows.length} ${plural(target)} from "${fileName}"${problems.length ? ` (${problems.length} row(s) with errors skipped)` : ''}`,
      meta: { collection, rows: rows.length, skipped: problems.length, format: file.format }
    })
    return created!
  })
  return viewOf(record, ctx.actor ? { id: ctx.actor.id, name: ctx.actor.name } : null)
}

/** The outcome of saving one row: a new entry, a new version, nothing new, or why it failed. */
type RowOutcome = 'created' | 'updated' | 'unchanged' | { failed: ImportIssue[] }

async function saveRow(as: ServiceContext, target: Target, row: Planned): Promise<RowOutcome> {
  if (row.issues.length) return { failed: row.issues }
  const input = await writeInput(as, target, row)
  if (!input) return { failed: [issue(IMPORT_ID_COLUMN, 'entryGone', 'This entry no longer exists')] }
  if (row.issues.length) return { failed: row.issues }
  try {
    if (!row.target) {
      await createEntry(as, target.slug, { data: input.data, note: 'Imported' })
      return 'created'
    }
    const saved = await saveEntry(as, target.slug, row.target.id, { data: input.data, baseVersionId: input.baseVersionId, note: 'Imported', ...(row.locale ? { locale: row.locale } : {}) })
    return saved.meta.latestVersionId === input.baseVersionId ? 'unchanged' : 'updated'
  } catch (error) {
    return { failed: issuesOf(error) }
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/** Ends an import: done, or failed with why. Its rows to save are let go, and its member run ends. */
export async function finishImport(ctx: ServiceContext, id: string, error: string | null): Promise<void> {
  const [ended] = await ctx.db.update(importRuns).set({ status: error ? 'failed' : 'done', error, rows: [], claimedAt: null, finishedAt: new Date() })
    .where(and(eq(importRuns.id, id), eq(importRuns.status, 'running'))).returning({ memberRun: importRuns.memberRun })
  if (ended) await endMemberRun(ctx, ended.memberRun)
}

/**
 * `ctx` as the team member who started the import, with their role as it is now (SHADE's member run), or why the
 * import stops: they are no longer active, or the run is gone.
 */
async function asMember(ctx: ServiceContext, record: ImportRecord): Promise<ServiceContext | string> {
  try {
    return await actAsTeamMember(ctx, record.memberRun)
  } catch (error) {
    if (isShadeError(error) && error.code === 'FORBIDDEN') return error.message
    throw error
  }
}

/**
 * Saves the next batch of an import's rows (the plugin's job), as the team member who started it, with their role as
 * it is at each row. Skipped when the import has done that batch or ended; handed back while another try has it
 * claimed. Each row's progress is kept as soon as it is saved; the next batch is queued at the end.
 */
export async function runBatch(ctx: ServiceContext, job: BatchJob, signal: AbortSignal): Promise<void> {
  const now = new Date()
  const stale = new Date(now.getTime() - IMPORT_CLAIM_MS)
  const [record] = await ctx.db.update(importRuns).set({ claimedAt: now })
    .where(and(eq(importRuns.id, job.id), eq(importRuns.batches, job.batches), eq(importRuns.status, 'running'), or(isNull(importRuns.claimedAt), lt(importRuns.claimedAt, stale))))
    .returning()
  if (!record) {
    const [claimed] = await ctx.db.select({ id: importRuns.id }).from(importRuns).where(and(eq(importRuns.id, job.id), eq(importRuns.batches, job.batches), eq(importRuns.status, 'running')))
    if (claimed) throw new QueueHandBack(HAND_BACK_MS, `The import ${job.id} runs a batch elsewhere; tried again later`)
    return
  }
  const config = getCollection(record.collection)
  if (!config) return finishImport(ctx, record.id, 'The collection no longer exists')
  const target: Target = { slug: record.collection, config, fields: config.fields }
  const first = await asMember(ctx, record)
  if (typeof first === 'string') return finishImport(ctx, record.id, first)
  const format = record.format as ImportFile['format']
  const columns = columnsOf(target, { format, columns: record.columns })
  const batch = record.rows.slice(record.done, record.done + IMPORT_BATCH)
  const planned = await prepareRows(first, target, columns, format, batch, record.locale ?? undefined)
  for (const row of planned) {
    if (signal.aborted) {
      // A stop (SHADE decision 0004 point 13.3): the claim is let go, so the job given back goes on at once from this row.
      await ctx.db.update(importRuns).set({ claimedAt: null }).where(and(eq(importRuns.id, record.id), eq(importRuns.claimedAt, now)))
      signal.throwIfAborted()
    }
    // As the member with their role as it is now: what they may no longer do fails row by row.
    const as = await asMember(ctx, record)
    if (typeof as === 'string') return finishImport(ctx, record.id, as)
    const outcome = await saveRow(as, target, row)
    const counts = outcome === 'created'
      ? { created: sql`${importRuns.created} + 1` }
      : outcome === 'updated'
        ? { updated: sql`${importRuns.updated} + 1` }
        : outcome === 'unchanged'
          ? { unchanged: sql`${importRuns.unchanged} + 1` }
          : { failed: sql`${importRuns.failed} + 1`, problems: sql`${importRuns.problems} || ${JSON.stringify([{ row: row.row, outcome: 'failed', issues: outcome.failed, values: row.values }])}::jsonb` }
    const kept = await ctx.db.update(importRuns).set({ done: sql`${importRuns.done} + 1`, ...counts })
      .where(and(eq(importRuns.id, record.id), eq(importRuns.claimedAt, now))).returning({ id: importRuns.id })
    // Another try took the import over (this one ran past its claim): it goes on from here.
    if (!kept.length) return
  }
  await inTransaction(ctx, async (tx) => {
    const [current] = await tx.db.update(importRuns).set({ batches: record.batches + 1, claimedAt: null })
      .where(and(eq(importRuns.id, record.id), eq(importRuns.claimedAt, now))).returning()
    if (!current) return
    if (current.done >= current.total) return finishImport(tx, current.id, null)
    await enqueueJob<BatchJob>(tx, 'batch', { id: current.id, batches: current.batches }, { key: `import:${current.id}` })
  })
}

/** Past its tries, the import is `failed` with the last error. */
export const giveUpBatch = (ctx: ServiceContext, job: BatchJob, error: unknown) => finishImport(ctx, job.id, errorText(error))

// ─── the result ───────────────────────────────────────────────────────────────────────────────────

function viewOf(record: ImportRecord, createdBy: { id: string, name: string } | null): ImportView {
  return {
    id: record.id,
    collection: record.collection,
    collectionName: getCollection(record.collection)?.labels.plural ?? record.collection,
    fileName: record.fileName,
    status: record.status as ImportView['status'],
    total: record.total,
    done: record.done,
    created: record.created,
    updated: record.updated,
    unchanged: record.unchanged,
    skipped: record.skipped,
    failed: record.failed,
    problems: record.problems.map(({ row, outcome, issues }): ImportProblem => ({ row, outcome, issues })),
    error: record.error,
    createdBy,
    createdAt: toIso(record.createdAt),
    finishedAt: toIsoOrNull(record.finishedAt)
  }
}

/** An import, for the member who started it (or an admin), who may still read its collection. NOT_FOUND otherwise. */
async function readImport(ctx: ServiceContext, id: string): Promise<ImportRecord> {
  const key = normalizeUuid(id)
  const [record] = key ? await ctx.db.select().from(importRuns).where(eq(importRuns.id, key)) : []
  if (!record) throw notFound({ key: 'import.errors.notFound' }, 'Import not found')
  // Read alone: a member whose role lost create or update since still sees how their import went.
  assertCan(ctx.actor, `collections.${record.collection}.read`)
  // The rows it skipped or could not save hold what was in the file: shown to whoever started it, and to admins.
  if (ctx.actor?.role !== 'admin' && record.createdBy !== ctx.actor?.id) throw notFound({ key: 'import.errors.notFound' }, 'Import not found')
  return record
}

/** An import's progress and result (SHADE decision 0008 point 15). Permission: read, and its own or an admin's. */
export async function getImport(ctx: ServiceContext, id: string): Promise<ImportView> {
  const record = await readImport(ctx, id)
  const name = record.createdBy ? (await teamMemberNames(ctx.db, [record.createdBy])).get(record.createdBy) : undefined
  return viewOf(record, record.createdBy && name !== undefined ? { id: record.createdBy, name } : null)
}

/**
 * The rows an import skipped or could not save, as CSV in SHADE's dialect (UTF-8 with a byte order mark, CRLF, formulas
 * guarded): the file's row number, its columns as the file had them (a JSON value as JSON), and the errors. Corrected,
 * it can be imported again.
 */
export async function importProblemsCsv(ctx: ServiceContext, id: string): Promise<{ collection: string, csv: string }> {
  const record = await readImport(ctx, id)
  const cell = (value: unknown) => (value === null || value === undefined ? '' : csvCell(typeof value === 'string' ? value : JSON.stringify(value)))
  const header = ['row', ...record.columns, 'errors']
  const lines = [...record.problems].sort((a, b) => a.row - b.row).map(problem => [
    String(problem.row),
    ...record.columns.map(name => cell(problem.values[name])),
    cell(problem.issues.map(found => (found.field ? `${found.field}: ${found.message}` : found.message)).join('; '))
  ].join(','))
  return { collection: record.collection, csv: `﻿${[header.map(name => cell(name)).join(','), ...lines].map(line => `${line}\r\n`).join('')}` }
}
