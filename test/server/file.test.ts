import { describe, expect, it } from 'vitest'
import { readImportFile } from '../../server/file.ts'
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from '../../shared/import.ts'

describe('readImportFile (SHADE decision 0008 point 15.1)', () => {
  it('reads a CSV file with a header row into rows by column, leaving out empty lines', () => {
    const file = readImportFile('posts.csv', '﻿title,slug\r\nOne,one\r\n\r\n"Two, too",two\r\n')
    expect(file).toEqual({
      format: 'csv',
      columns: ['title', 'slug'],
      rows: [{ row: 2, values: { title: 'One', slug: 'one' } }, { row: 4, values: { title: 'Two, too', slug: 'two' } }]
    })
  })

  it('refuses a CSV row with more cells than the header, a header twice, and a quote never closed', () => {
    expect(() => readImportFile('a.csv', 'a,b\n1,2,3\n')).toThrow(expect.objectContaining({ key: 'import.errors.csvCells', params: { row: 2 } }))
    expect(() => readImportFile('a.csv', 'a,a\n1,2\n')).toThrow(expect.objectContaining({ key: 'import.errors.columnTwice', params: { column: 'a' } }))
    expect(() => readImportFile('a.csv', 'a\n"open')).toThrow(expect.objectContaining({ code: 'VALIDATION', key: 'import.errors.csvQuote' }))
  })

  it('reads a JSON array of objects, each its number in the array', () => {
    const file = readImportFile('posts.json', '[{"title":"One","seo":{"title":"x"}},{"title":"Two"}]')
    expect(file).toEqual({
      format: 'json',
      columns: ['title', 'seo'],
      rows: [{ row: 1, values: { title: 'One', seo: { title: 'x' } } }, { row: 2, values: { title: 'Two' } }]
    })
  })

  it('refuses JSON that is not an array of objects, and a file of another kind', () => {
    expect(() => readImportFile('a.json', '{"title":"x"}')).toThrow(expect.objectContaining({ key: 'import.errors.jsonShape' }))
    expect(() => readImportFile('a.json', '[1]')).toThrow(expect.objectContaining({ key: 'import.errors.jsonShape' }))
    expect(() => readImportFile('a.json', '[{')).toThrow(expect.objectContaining({ key: 'import.errors.jsonSyntax' }))
    expect(() => readImportFile('a.xlsx', 'x')).toThrow(expect.objectContaining({ key: 'import.errors.format' }))
  })

  it('refuses a file over 5 MB as UTF-8, one over 5,000 rows, and an empty one', () => {
    expect(() => readImportFile('a.csv', 'é'.repeat(IMPORT_MAX_BYTES / 2 + 1))).toThrow(expect.objectContaining({ key: 'import.errors.tooLarge' }))
    const many = `title\n${Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `t${i}`).join('\n')}\n`
    expect(() => readImportFile('a.csv', many)).toThrow(expect.objectContaining({ key: 'import.errors.tooManyRows' }))
    expect(readImportFile('a.csv', `title\n${Array.from({ length: IMPORT_MAX_ROWS }, (_, i) => `t${i}`).join('\n')}\n`).rows).toHaveLength(IMPORT_MAX_ROWS)
    expect(() => readImportFile('a.json', JSON.stringify(Array.from({ length: IMPORT_MAX_ROWS + 1 }, () => ({}))))).toThrow(expect.objectContaining({ key: 'import.errors.tooManyRows' }))
    expect(() => readImportFile('a.csv', 'title\n')).toThrow(expect.objectContaining({ key: 'import.errors.empty' }))
    expect(() => readImportFile('a.json', '[]')).toThrow(expect.objectContaining({ key: 'import.errors.empty' }))
  })
})
