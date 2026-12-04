import { expect, test } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'

/*
 * Import and export (SHADE decision 0008 point 15): from a collection's list, the module's button opens its page; a CSV
 * file is checked row by row first (a new draft, an update of which post, or what is wrong), then imported with the
 * rows with errors skipped, as the member who started it; the result screen follows the job to the end and offers the
 * rows that were not imported as CSV. The posts' CSV goes back in. The posts are the test fixture's (import-probe).
 * Every screen meets WCAG 2.1 AA (SHADE decision 0015).
 */

const POSTS = '/api/collections/import-probe-posts'

test.beforeEach(async ({ page }) => {
  for (const plugin of ['import-probe', 'import']) {
    expect((await page.request.put(`/api/packages/catalog/${plugin}/enabled`, { data: { enabled: true } })).ok()).toBe(true)
  }
})

test('checks a CSV file row by row, imports it as drafts and shows the result', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post(POSTS, { data: { data: { title: `Bestaand ${stamp}`, slug: `bestaand-${stamp}` } } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  await page.goto('/collections/import-probe-posts')
  await page.getByTestId('list-action-import').click()
  await expect(page).toHaveURL(/\/plugins\/import\/collection\?collection=import-probe-posts$/)
  const section = page.getByTestId('import-section')
  await expect(section.getByRole('heading', { name: 'Import Posts' })).toBeVisible()
  const csv = [
    'title,slug,colour',
    `Nieuw ${stamp},nieuw-${stamp},blauw`,
    `Bijgewerkt ${stamp},bestaand-${stamp},`,
    `Fout ${stamp},niet een slug,`
  ].join('\r\n')
  await section.getByTestId('import-file').setInputFiles({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from(`﻿${csv}\r\n`) })
  await section.getByRole('button', { name: 'Check the file' }).click()

  // The dry run: one new draft, one update of the post with that slug, one error; the unknown column is named.
  await expect(section.getByTestId('import-summary')).toHaveText('New drafts: 1. Updates: 1. Rows with errors: 1.')
  await expect(section.getByTestId('import-ignored')).toContainText('colour (no such field)')
  const rows = section.getByTestId('import-rows').getByRole('row')
  await expect(rows.filter({ hasText: `Nieuw ${stamp}` })).toContainText('New draft')
  await expect(rows.filter({ hasText: `Updates Bestaand ${stamp}` })).toContainText('Update')
  await expect(rows.filter({ has: page.getByRole('rowheader', { name: '4' }) })).toContainText('slug:')
  await expectAccessible(page)
  // Nothing was written yet, and rows with errors stop the import until they are skipped.
  expect((await (await page.request.get(`${POSTS}/${id}`)).json() as { data: { title: string } }).data.title).toBe(`Bestaand ${stamp}`)
  const start = section.getByTestId('import-start')
  await expect(start).toBeDisabled()
  await section.getByLabel('Skip the rows with errors').check()
  await start.click()

  // The result screen follows the import to the end.
  await expect(page).toHaveURL(/\/plugins\/import\/result\?id=[0-9a-f-]+$/)
  const result = page.getByTestId('import-result')
  await expect(result.getByTestId('import-status')).toHaveText('Done', { timeout: 30_000 })
  await expect(result.getByTestId('import-created')).toHaveText('1')
  await expect(result.getByTestId('import-updated')).toHaveText('1')
  await expect(result.getByTestId('import-skipped')).toHaveText('1')
  await expect(result.getByTestId('import-problems').getByRole('row').filter({ hasText: 'Skipped' })).toContainText('slug:')
  await expectAccessible(page)

  // The rows that were not imported, with why, to correct and import again.
  const importId = new URL(page.url()).searchParams.get('id')
  const download = await page.request.get(`/api/packages/import/imports/${importId}/problems.csv`)
  expect(download.ok()).toBe(true)
  expect(await download.text()).toContain(`4,Fout ${stamp},niet een slug,,"slug: `)
  await expect(result.getByTestId('import-download')).toBeVisible()

  // Imported as drafts: the update is a new version of the post, published nowhere.
  const updated = await (await page.request.get(`${POSTS}/${id}`)).json() as { data: { title: string }, meta: { status: string } }
  expect(updated).toMatchObject({ data: { title: `Bijgewerkt ${stamp}` }, meta: { status: 'draft' } })
  // The top bar links back to the collection the import was for.
  await page.getByRole('navigation', { name: 'Where you are' }).getByRole('link', { name: 'Posts' }).click()
  await expect(page.getByRole('link', { name: `Nieuw ${stamp}` })).toBeVisible()
})

test('exports the posts as CSV, which goes back in, and takes a file larger than the API\'s usual limit', async ({ page }) => {
  const stamp = Date.now()
  const created = await page.request.post(POSTS, { data: { data: { title: `Mok ${stamp}`, slug: `mok-${stamp}`, price: 1250 } } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  await page.goto('/plugins/import/collection?collection=import-probe-posts')
  const exportSection = page.getByTestId('export-section')
  await expect(exportSection.getByRole('heading', { name: 'Export' })).toBeVisible()
  await expectAccessible(page)
  const [download] = await Promise.all([page.waitForEvent('download'), exportSection.getByTestId('export-download').click()])
  expect(download.suggestedFilename()).toBe('import-probe-posts.csv')
  const csv = await (await page.request.get('/api/packages/import/export.csv?collection=import-probe-posts')).text()
  expect(csv).toContain(`${id},,Mok ${stamp},mok-${stamp},`)
  expect(csv).toContain(',12.50,')

  // Back in through the check: the post it names, unchanged. A file over 1 MB (the API's default) is taken too. A switch
  // takes no empty cell (an empty cell is no value), so the rows fill it.
  const padding = `\r\n${Array.from({ length: 4000 }, (_, i) => `,,Vulling ${i},vulling-${stamp}-${i},,${'x'.repeat(290)},,false`).join('\r\n')}`
  const check = await page.request.post('/api/packages/import/check', { data: { collection: 'import-probe-posts', name: 'posts.csv', text: `${csv.trimEnd()}${padding}\r\n` } })
  expect(check.ok()).toBe(true)
  const body = await check.json() as { rows: { action: string, entry?: { id: string } }[] }
  expect(body.rows.find(row => row.entry?.id === id)).toMatchObject({ action: 'update' })
  expect(body.rows.filter(row => row.action === 'create')).toHaveLength(4000)
})
