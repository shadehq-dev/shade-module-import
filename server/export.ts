import '../shared/actions.ts'
import { assertCan, csvCell, fieldToText, getEntryText, listEntries, notFound, parseInput, readSiteSettings, validation, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { getCollection, isTranslatable, type FieldDescriptor } from '@shadestack/plugin-sdk/shared'
import { ExportQuery, IMPORT_ID_COLUMN, IMPORT_LOCALE_COLUMN } from '../shared/import.ts'

/*
 * A collection's entries as CSV (batch E5), in SHADE's dialect (UTF-8 with a byte order mark, CRLF, formulas guarded),
 * so the file goes back in through the import: `id`, `locale`, then each top-level field one cell can hold, written as
 * the import reads it (money in euros, yes or no as `true`/`false`, an entry or a file by its id). Each entry's working
 * copy, the latest saved, as the member sees it: the fields their role hides are left out (SHADE decision 0006 point 16).
 * In another language than the default, only the fields with text per language, and that language's stored text.
 */

/** Entries read per page. */
const PAGE = 100

/** The entries of a collection as CSV, with the file's name. Permission: the collection's read action. */
export async function entriesCsv(ctx: ServiceContext, query: unknown): Promise<{ fileName: string, csv: string }> {
  const { collection, locale } = parseInput(ExportQuery, query)
  const config = getCollection(collection)
  if (!config) throw notFound({ key: 'import.errors.collectionNotFound' }, 'Collection not found')
  assertCan(ctx.actor, `collections.${collection}.read`)
  if (config.singleton) throw validation({ key: 'import.errors.singletonExport', params: { item: config.labels.singular } }, `${config.labels.singular} is a single entry: there is no list to export`)
  const { languages } = await readSiteSettings(ctx.db)
  const codes = [languages.default, ...languages.others.map(other => other.code)]
  if (locale !== undefined && !codes.includes(locale)) throw validation({ key: 'import.errors.unknownLanguage', params: { language: locale } }, `"${locale}" is not one of the site's languages`)
  const translation = locale !== undefined && locale !== languages.default ? locale : undefined

  const written = (field: FieldDescriptor) => fieldToText(field) !== null && (translation === undefined || isTranslatable(field))
  const rows: string[] = []
  let fields: FieldDescriptor[] | null = null
  for (let page = 1; ; page++) {
    const { items, total } = await listEntries(ctx, collection, { page, perPage: PAGE, sort: 'createdAt' })
    // The columns of the fields the member sees: a field their role hides is in no entry's data.
    fields ??= config.fields.filter(field => written(field) && (!items.length || items.some(item => field.name in item.data)))
    for (const item of items) {
      const data = translation === undefined ? item.data : await getEntryText(ctx, collection, item.id, translation)
      rows.push([
        csvCell(item.id),
        csvCell(translation ?? ''),
        ...fields.map((field) => {
          const value = data[field.name]
          return value === null || value === undefined ? '' : csvCell(fieldToText(field)!(value))
        })
      ].join(','))
    }
    if (page * PAGE >= total) break
  }
  const header = [IMPORT_ID_COLUMN, IMPORT_LOCALE_COLUMN, ...(fields ?? []).map(field => field.name)].map(name => csvCell(name)).join(',')
  return {
    fileName: `${collection}${translation ? `-${translation}` : ''}.csv`,
    csv: `﻿${[header, ...rows].map(line => `${line}\r\n`).join('')}`
  }
}
