import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deleteEntry, listEntryVersions, publishEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { createEntry, getEntry, listEntries, purgeExpired, runQueuedJobs, sessionRouteContext, setCustomRoles, tables, testInstance, type TestInstance } from '@shadestack/module-sdk/testing'
import importModule from '../../module.ts'
import { checkImport, getImport, IMPORT_BATCH, importProblemsCsv, runBatch, startImport } from '../../server/import.ts'
import { importRuns } from '../../server/imports.sql.ts'
import probe, { CATEGORIES, NOTES, POSTS } from '../testing/fixtures/import-probe/module.ts'

// Importing entries into one collection (SHADE decision 0008 point 15), as the team member who started it (decision
// 0010 point 11). Integration tests against Postgres (the module SDK's test instance).

type Actor = NonNullable<ServiceContext['actor']>

const moduleDirs = {
  import: fileURLToPath(new URL('../..', import.meta.url)),
  'import-probe': fileURLToPath(new URL('../testing/fixtures/import-probe', import.meta.url))
}
const verbs = (slug: string, ...list: string[]) => list.map(verb => `collections.${slug}.${verb}`)
const csv = (collection: string, text: string, extra: Record<string, unknown> = {}) => ({ collection, name: 'posts.csv', text, ...extra })
const json = (collection: string, value: unknown, extra: Record<string, unknown> = {}) => ({ collection, name: 'posts.json', text: JSON.stringify(value), ...extra })

describe('importing entries (SHADE decision 0008 point 15)', () => {
  let test: TestInstance
  let editor: Actor
  let writer: Actor

  beforeEach(async () => {
    test = await testInstance([importModule, probe], { moduleDirs, site: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create') }])
    // The role's row, for the member's reference to it; what it grants is what setCustomRoles says.
    await test.owner.insert(tables.teamRoles).values({ key: 'writer', name: 'Writer' })
    const [eva] = await test.owner.insert(tables.teamMembers).values({ email: 'eva@example.org', name: 'Eva', role: 'editor' }).returning()
    const [wim] = await test.owner.insert(tables.teamMembers).values({ email: 'wim@example.org', name: 'Wim', role: 'editor', customRole: 'writer' }).returning()
    editor = { id: eva!.id, role: 'editor', name: 'Eva' }
    writer = { id: wim!.id, role: 'editor', name: 'Wim', customRole: 'writer' }
  })

  afterEach(async () => {
    setCustomRoles([])
    await test.close()
  })

  /** The import's session route, for `actor` signed in with the cookie. */
  const as = (actor: Actor = editor) => sessionRouteContext(test.ctx('editor', { extra: { actor } }))
  /** The worker: the module's jobs, until none are due. */
  const work = async () => {
    for (let round = 0; round < 20; round++) if (!(await runQueuedJobs(test.ctx(null))).length) return
  }
  const post = (title: string, slug: string, extra: Record<string, unknown> = {}) => createEntry(as(), POSTS, { data: { title, slug, ...extra } })

  it('answers per row in a dry run: a new draft, a new version of which entry, or what is wrong; and writes nothing', async () => {
    const fietsen = await post('Fietsen', 'fietsen')
    const wandelen = await post('Wandelen', 'wandelen')
    const check = await checkImport(as(), csv(POSTS, [
      'id,title,slug,date,body,colour',
      ',Zwemmen,zwemmen,2026-11-14,,blue',
      ',Fietsen in de regen,fietsen,,,',
      `${wandelen.id},Wandelen!,wandelen-2,,,`,
      ',Leeg,niet een slug,,,',
      ',Datum,datum,14-11-2026,,',
      '00000000-0000-4000-8000-000000000000,Weg,weg,,,'
    ].join('\r\n')))
    expect(check.ignoredColumns).toEqual([{ column: 'body', reason: 'nested' }, { column: 'colour', reason: 'unknown' }])
    expect(check.rows).toEqual([
      { row: 2, action: 'create', title: 'Zwemmen' },
      { row: 3, action: 'update', entry: { id: fietsen.id, title: 'Fietsen' }, title: 'Fietsen in de regen' },
      { row: 4, action: 'update', entry: { id: wandelen.id, title: 'Wandelen' }, title: 'Wandelen!' },
      { row: 5, action: 'error', issues: [expect.objectContaining({ field: 'slug' })] },
      { row: 6, action: 'error', issues: [expect.objectContaining({ field: 'date' })] },
      { row: 7, action: 'error', issues: [expect.objectContaining({ field: 'id', key: 'import.errors.idNotFound' })] }
    ])
    expect(check.totals).toEqual({ create: 1, update: 2, error: 3 })
    expect((await listEntries(as(), POSTS, {})).total).toBe(2)
    expect((await getEntry(as(), POSTS, fietsen.id)).data.title).toBe('Fietsen')
  })

  it('creates drafts and updates entries by slug and by id as new versions, publishing nothing', async () => {
    const fietsen = await post('Fietsen', 'fietsen', { excerpt: 'Op de fiets', price: 1250, featured: true })
    const published = await publishEntry(as(), POSTS, fietsen.id, {})
    const wandelen = await post('Wandelen', 'wandelen')
    const started = await startImport(as(), json(POSTS, [
      { title: 'Zwemmen', slug: 'zwemmen' },
      { title: 'Fietsen in de regen', slug: 'fietsen' },
      { id: wandelen.id, title: 'Wandelen!', slug: 'wandelen-2' },
      { id: wandelen.id, title: 'Wandelen!', slug: 'wandelen-2' }
    ]))
    expect(started).toMatchObject({ status: 'running', total: 4, done: 0 })
    await work()

    const result = await getImport(as(), started.id)
    expect(result).toMatchObject({ status: 'done', total: 4, done: 4, created: 1, updated: 2, unchanged: 1, skipped: 0, failed: 0, problems: [], createdBy: { id: editor.id, name: 'Eva' } })
    const zwemmen = (await listEntries(as(), POSTS, { where: { slug: { eq: 'zwemmen' } } })).items[0]!
    expect(zwemmen.meta).toMatchObject({ status: 'draft', publishedVersionId: null, createdBy: editor.id })
    // An update keeps what the file leaves out, and the published version stays live.
    const updated = await getEntry(as(), POSTS, fietsen.id)
    expect(updated.data).toMatchObject({ title: 'Fietsen in de regen', slug: 'fietsen', excerpt: 'Op de fiets', price: 1250, featured: true })
    expect(updated.meta).toMatchObject({ status: 'published', publishedVersionId: published.meta.publishedVersionId, hasUnpublishedChanges: true })
    expect((await listEntryVersions(as(), POSTS, fietsen.id, {})).items[0]).toMatchObject({ note: 'Imported', authorId: editor.id })
    expect((await getEntry(as(), POSTS, wandelen.id)).data).toMatchObject({ title: 'Wandelen!', slug: 'wandelen-2' })
    expect((await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'import.start'))).map(entry => entry.actorId)).toEqual([editor.id])
    expect((await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, `collections.${POSTS}.create`))).filter(entry => entry.summary.includes('Zwemmen')).map(entry => entry.actorId)).toEqual([editor.id])
    // The member run ends with the import.
    expect(await test.owner.select().from(tables.teamMemberRuns)).toEqual([])
  })

  it('reads money in euros and yes or no from CSV cells', async () => {
    const started = await startImport(as(), csv(POSTS, 'title,slug,price,featured\nMok,mok,12.50,ja\nBord,bord,3,no\n'))
    await work()
    expect(await getImport(as(), started.id)).toMatchObject({ status: 'done', created: 2 })
    const saved = (await listEntries(as(), POSTS, { sort: 'title' })).items.map(entry => [entry.data.title, entry.data.price, entry.data.featured])
    expect(saved).toEqual([['Bord', 300, false], ['Mok', 1250, true]])
  })

  it('imports a language\'s text into the entries it names, by the slug in that language or the default one', async () => {
    const fietsen = await post('Fietsen', 'fietsen', { excerpt: 'Op de fiets' })
    await startImport(as(), csv(POSTS, 'slug,title,excerpt\nfietsen,Cycling,By bike\nnieuw,New,\n', { locale: 'en', skipErrors: true }))
    await work()
    expect((await getEntry(as(), POSTS, fietsen.id, { locale: 'en' })).data).toMatchObject({ title: 'Cycling', excerpt: 'By bike' })
    expect((await getEntry(as(), POSTS, fietsen.id)).data).toMatchObject({ title: 'Fietsen', excerpt: 'Op de fiets' })
    const check = await checkImport(as(), csv(POSTS, 'slug,locale,title,date\nfietsen,en,Cycling again,2026-01-01\nnieuw,en,New,\nfietsen,de,Radfahren,\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'error', issues: [expect.objectContaining({ field: 'date', key: 'import.errors.notTranslatable' })] },
      { row: 3, action: 'error', issues: [expect.objectContaining({ key: 'import.errors.languageNeedsEntry' })] },
      { row: 4, action: 'error', issues: [expect.objectContaining({ field: 'locale', key: 'import.errors.unknownLanguage' })] }
    ])
  })

  it('looks up relations by slug and media by file name, and says which it could not find', async () => {
    const news = await createEntry(as(), CATEGORIES, { data: { name: 'Nieuws', slug: 'nieuws' } })
    const check = await checkImport(as(), csv(POSTS, `title,slug,category,image\nA,a,nieuws,\nB,b,weg,\nC,c,${news.id},\nD,d,,weg.jpg\n`))
    expect(check.rows.map(row => row.action)).toEqual(['create', 'error', 'create', 'error'])
    expect(check.rows[1]).toMatchObject({ issues: [{ field: 'category', key: 'import.errors.entryNotFound', params: { item: 'category', value: 'weg' } }] })
    expect(check.rows[3]).toMatchObject({ issues: [{ field: 'image', key: 'import.errors.fileNotFound', params: { value: 'weg.jpg' } }] })
    await startImport(as(), csv(POSTS, 'title,slug,category\nA,a,nieuws\n'))
    await work()
    expect((await listEntries(as(), POSTS, {})).items[0]!.data.category).toBe(news.id)
  })

  it('checks every row against the member\'s actions, row by row', async () => {
    const fietsen = await post('Fietsen', 'fietsen')
    const check = await checkImport(as(writer), csv(POSTS, 'title,slug\nNieuw,nieuw\nFietsen!,fietsen\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'create', title: 'Nieuw' },
      { row: 3, action: 'error', issues: [expect.objectContaining({ key: 'import.errors.mayNotUpdate' })] }
    ])
    expect((await getEntry(as(), POSTS, fietsen.id)).data.title).toBe('Fietsen')
    // Neither create nor update: no import at all; a collection without drafts is never imported into.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read') }])
    await expect(checkImport(as(writer), csv(POSTS, 'title,slug\nA,a\n'))).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'import.errors.forbidden' })
    await expect(checkImport(as(), csv(NOTES, 'title\nA\n'))).rejects.toMatchObject({ code: 'VALIDATION', key: 'import.errors.noDrafts' })
  })

  it('runs each row as the member, with their role as it is when it runs, and stops for a member no longer active', async () => {
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create') }])
    const started = await startImport(as(writer), csv(POSTS, 'title,slug\nEen,een\nTwee,twee\n'))
    // Their role loses create before the worker gets to it: every row fails, as their own save would.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read') }])
    await work()
    const result = await getImport(as(writer), started.id)
    expect(result).toMatchObject({ status: 'done', created: 0, failed: 2 })
    expect(result.problems[0]).toMatchObject({ row: 2, outcome: 'failed', issues: [expect.objectContaining({ message: expect.stringContaining(`may not perform "collections.${POSTS}.create"`) })] })
    // A member no longer active: the import stops.
    setCustomRoles([{ key: 'writer', actions: verbs(POSTS, 'read', 'create') }])
    const next = await startImport(as(writer), csv(POSTS, 'title,slug\nDrie,drie\n'))
    await test.owner.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, writer.id))
    await work()
    expect(await getImport(as(writer), next.id)).toMatchObject({ status: 'failed', error: 'The team member who started this work is no longer active', created: 0 })
  })

  it('starts only on a session request of a team member, never for a context it made up', async () => {
    await expect(startImport(test.ctx('editor', { extra: { actor: editor } }), csv(POSTS, 'title,slug\nA,a\n'))).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.errors.memberRunSessionOnly' })
    expect(await test.owner.select().from(importRuns)).toEqual([])
  })

  it('refuses a slug an entry in the trash keeps, naming the trash, and a unique value twice in the file', async () => {
    const fietsen = await post('Fietsen', 'fietsen')
    await deleteEntry(as(), POSTS, fietsen.id)
    const check = await checkImport(as(), csv(POSTS, 'title,slug\nFietsen,fietsen\nEen,een\nNog een,een\n'))
    expect(check.rows).toEqual([
      { row: 2, action: 'error', issues: [expect.objectContaining({ field: 'slug', key: 'entries.errors.uniqueInTrash' })] },
      { row: 3, action: 'create', title: 'Een' },
      { row: 4, action: 'error', issues: [expect.objectContaining({ field: 'slug', key: 'import.errors.uniqueInFile', params: { row: 3, field: 'slug' } })] }
    ])
    const byId = await checkImport(as(), csv(POSTS, `id,title\n${fietsen.id},Terug\n`))
    expect(byId.rows[0]).toMatchObject({ action: 'error', issues: [{ field: 'id', key: 'import.errors.inTrash' }] })
  })

  it('refuses a file with errors unless they are skipped, and gives the skipped and failed rows back as CSV', async () => {
    await expect(startImport(as(), csv(POSTS, 'title,slug\nLeeg,niet een slug\nGoed,goed\n'))).rejects.toMatchObject({ code: 'VALIDATION', key: 'import.errors.rowsWithErrors', params: { count: 1 } })
    await expect(startImport(as(), csv(POSTS, 'title,slug\nLeeg,niet een slug\n', { skipErrors: true }))).rejects.toMatchObject({ key: 'import.errors.nothingToImport' })
    const started = await startImport(as(), csv(POSTS, 'title,slug,colour\nLeeg,niet een slug,rood\nGoed,goed,blauw\n"=1+1, ""quoted""",formule,\n', { skipErrors: true }))
    expect(started).toMatchObject({ total: 2, skipped: 1 })
    // Taken meanwhile by an entry now in the trash, so the run's own save refuses its row.
    await deleteEntry(as(), POSTS, (await post('Formule', 'formule')).id)
    await work()
    expect(await getImport(as(), started.id)).toMatchObject({ status: 'done', created: 1, skipped: 1, failed: 1 })
    const { csv: file } = await importProblemsCsv(as(), started.id)
    expect(file.startsWith('﻿row,title,slug,colour,errors\r\n')).toBe(true)
    const lines = file.slice(1).split('\r\n')
    expect(lines[1]).toMatch(/^2,Leeg,niet een slug,rood,"?slug: /)
    expect(lines[2]).toMatch(/^4,"'=1\+1, ""quoted""",formule,,/)
    // Another member never sees it: what it holds came from someone else's file.
    await expect(getImport(as(writer), started.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('lets go of its claim when the worker stops, so the batch goes on at once from where it was', async () => {
    const started = await startImport(as(), csv(POSTS, 'title,slug\nEen,een\n'))
    const stop = new AbortController()
    stop.abort()
    await expect(runBatch(test.ctx(null), { id: started.id, batches: 0 }, stop.signal)).rejects.toBeTruthy()
    const [record] = await test.owner.select().from(importRuns).where(eq(importRuns.id, started.id))
    expect(record).toMatchObject({ claimedAt: null, done: 0, status: 'running' })
    await work()
    expect(await getImport(as(), started.id)).toMatchObject({ status: 'done', created: 1 })
  })

  it('deletes an import 30 days after it ended, through retention, and never one still running', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const done = await startImport(as(), csv(POSTS, 'title,slug\nEen,een\n'))
    await work()
    const running = await startImport(as(), csv(POSTS, 'title,slug\nTwee,twee\n'))
    const admin = test.ctx('admin')
    expect((await purgeExpired(admin, new Date(Date.now() + 29 * DAY_MS)))['import.imports']).toBeUndefined()
    expect((await purgeExpired(admin, new Date(Date.now() + 31 * DAY_MS)))['import.imports']).toBe(1)
    expect((await test.owner.select({ id: importRuns.id }).from(importRuns)).map(row => row.id)).toEqual([running.id])
    await expect(getImport(as(), done.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('saves a long file in batches, each its own job', async () => {
    const rows = Array.from({ length: IMPORT_BATCH + 5 }, (_, i) => `Post ${i},post-${i}`)
    const started = await startImport(as(), csv(POSTS, `title,slug\n${rows.join('\n')}\n`))
    await work()
    expect(await getImport(as(), started.id)).toMatchObject({ status: 'done', done: IMPORT_BATCH + 5, created: IMPORT_BATCH + 5 })
    const [record] = await test.owner.select().from(importRuns).where(eq(importRuns.id, started.id))
    expect(record).toMatchObject({ rows: [], batches: 2 })
  })
})
