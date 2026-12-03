import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deleteEntry, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { createEntry, getEntry, listEntries, runQueuedJobs, sessionRouteContext, setCustomRoles, tables, testInstance, type TestInstance } from '@shadestack/plugin-sdk/testing'
import importPlugin from '../../plugin.ts'
import { entriesCsv } from '../../server/export.ts'
import { getImport, startImport } from '../../server/import.ts'
import probe, { CATEGORIES, NOTES, POSTS } from '../testing/fixtures/import-probe/plugin.ts'

// A collection's entries as CSV (batch E5), in the dialect the import reads, so the file goes back in.

type Actor = NonNullable<ServiceContext['actor']>

const pluginDirs = {
  import: fileURLToPath(new URL('../..', import.meta.url)),
  'import-probe': fileURLToPath(new URL('../testing/fixtures/import-probe', import.meta.url))
}

describe('the entries CSV', () => {
  let test: TestInstance
  let editor: Actor

  beforeEach(async () => {
    test = await testInstance([importPlugin, probe], { pluginDirs, site: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })
    const [eva] = await test.owner.insert(tables.teamMembers).values({ email: 'eva@example.org', name: 'Eva', role: 'editor' }).returning()
    editor = { id: eva!.id, role: 'editor', name: 'Eva' }
  })

  afterEach(async () => {
    setCustomRoles([])
    await test.close()
  })

  const as = (actor: Actor = editor) => sessionRouteContext(test.ctx('editor', { extra: { actor } }))
  const work = async () => {
    for (let round = 0; round < 20; round++) if (!(await runQueuedJobs(test.ctx(null))).length) return
  }

  it('writes every entry\'s id and the fields one cell holds, as the import reads them, and goes back in unchanged', async () => {
    const news = await createEntry(as(), CATEGORIES, { data: { name: 'Nieuws', slug: 'nieuws' } })
    const mok = await createEntry(as(), POSTS, { data: { title: '=Mok, groot', slug: 'mok', price: 1250, featured: true, date: '2026-11-18', category: news.id, excerpt: 'Een "mok"' } })
    const { fileName, csv } = await entriesCsv(as(), { collection: POSTS })
    expect(fileName).toBe(`${POSTS}.csv`)
    const lines = csv.slice(1).split('\r\n')
    expect(lines[0]).toBe('id,locale,title,slug,date,excerpt,price,featured,image,category')
    expect(lines[1]).toBe(`${mok.id},,"'=Mok, groot",mok,2026-11-18,"Een ""mok""",12.50,true,,${news.id}`)

    const started = await startImport(as(), { collection: POSTS, name: fileName, text: csv })
    await work()
    expect(await getImport(as(), started.id)).toMatchObject({ status: 'done', unchanged: 1, failed: 0 })
    expect((await getEntry(as(), POSTS, mok.id)).data).toMatchObject({ title: '=Mok, groot', price: 1250, featured: true, category: news.id })
  })

  it('writes another language\'s text: only the fields with text per language', async () => {
    const mok = await createEntry(as(), POSTS, { data: { title: 'Mok', slug: 'mok', excerpt: 'Een mok' } })
    const { fileName, csv } = await entriesCsv(as(), { collection: POSTS, locale: 'en' })
    expect(fileName).toBe(`${POSTS}-en.csv`)
    const lines = csv.slice(1).split('\r\n')
    expect(lines[0]).toBe('id,locale,title,slug,excerpt')
    expect(lines[1]).toBe(`${mok.id},en,,,`)
  })

  it('leaves out what the member\'s role hides, and refuses a member who may not read the collection', async () => {
    await createEntry(as(), POSTS, { data: { title: 'Mok', slug: 'mok', excerpt: 'Geheim' } })
    setCustomRoles([{ key: 'reader', actions: [`collections.${POSTS}.read`], fieldRules: { [POSTS]: { excerpt: 'hidden' } } }])
    const reader = { ...editor, customRole: 'reader' }
    expect((await entriesCsv(as(reader), { collection: POSTS })).csv).not.toContain('excerpt')
    await expect(entriesCsv(as(reader), { collection: NOTES })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(entriesCsv(as(), { collection: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
