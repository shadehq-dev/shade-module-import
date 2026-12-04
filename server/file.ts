import { CsvSyntaxError, parseCsv, validation } from '@shadestack/module-sdk/server'
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from '../shared/import.ts'

/*
 * Reading an import's file (SHADE decision 0008 point 15.1): CSV in the dialect SHADE's own exports write (UTF-8, an
 * optional byte order mark, a header row, commas, RFC 4180 quotes, CRLF or LF, and a `'` before a value a spreadsheet
 * would take for a formula), or JSON, an array of objects. The browser reads the file as UTF-8 and sends its text.
 */

/** One row of a file: where it starts (the header is row 1 in a CSV; a JSON array counts from 1), and its values by column. */
export interface ImportFileRow {
  row: number
  values: Record<string, unknown>
}

export interface ImportFile {
  format: 'csv' | 'json'
  /** Every column, in the file's order (a JSON file's: each key as it first appears). */
  columns: string[]
  rows: ImportFileRow[]
}

/** The rows of a CSV text (SHADE's reader), a malformed one as VALIDATION. */
function csvRows(text: string): { line: number, cells: string[] }[] {
  try {
    return parseCsv(text)
  } catch (error) {
    if (error instanceof CsvSyntaxError) throw validation({ key: 'import.errors.csvQuote', params: { line: error.line } }, error.message)
    throw error
  }
}

/** Whether a CSV row is empty: one empty cell (a blank line). */
const blank = (cells: string[]) => cells.length === 1 && cells[0] === ''

function readCsv(text: string): ImportFile {
  const [header, ...rest] = csvRows(text).filter(row => !blank(row.cells))
  const columns = (header?.cells ?? []).map(column => column.trim())
  const seen = new Set<string>()
  for (const column of columns) {
    if (seen.has(column)) throw validation({ key: 'import.errors.columnTwice', params: { column } }, `The column "${column}" is in the header twice`)
    seen.add(column)
  }
  if (rest.length > IMPORT_MAX_ROWS) throw validation({ key: 'import.errors.tooManyRows', params: { max: IMPORT_MAX_ROWS } }, `A file has at most ${IMPORT_MAX_ROWS} rows`)
  const rows = rest.map(({ line, cells }) => {
    if (cells.length > columns.length) throw validation({ key: 'import.errors.csvCells', params: { row: line } }, `Row ${line} has more cells than the header has columns`)
    // A row with fewer cells leaves the last columns empty, as spreadsheets write them.
    return { row: line, values: Object.fromEntries(columns.map((column, index) => [column, cells[index] ?? ''])) }
  })
  return { format: 'csv', columns, rows }
}

function readJson(text: string): ImportFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(text.startsWith('﻿') ? text.slice(1) : text)
  } catch {
    throw validation({ key: 'import.errors.jsonSyntax' }, 'The file is not valid JSON')
  }
  if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw validation({ key: 'import.errors.jsonShape' }, 'A JSON file holds an array of objects, one per entry')
  }
  if (parsed.length > IMPORT_MAX_ROWS) throw validation({ key: 'import.errors.tooManyRows', params: { max: IMPORT_MAX_ROWS } }, `A file has at most ${IMPORT_MAX_ROWS} rows`)
  const columns = [...new Set(parsed.flatMap(item => Object.keys(item as object)))]
  return { format: 'json', columns, rows: parsed.map((values, index) => ({ row: index + 1, values: values as Record<string, unknown> })) }
}

/**
 * An import's file, by its name's extension (`.csv` or `.json`): its columns and rows. VALIDATION for a file over 5 MB
 * (counted as UTF-8) or 5,000 rows, without rows, or not in its format.
 */
export function readImportFile(name: string, text: string): ImportFile {
  if (new TextEncoder().encode(text).byteLength > IMPORT_MAX_BYTES) throw validation({ key: 'import.errors.tooLarge', params: { mb: IMPORT_MAX_BYTES / 1024 / 1024 } }, 'A file is at most 5 MB')
  const format = /\.csv$/i.test(name) ? 'csv' : /\.json$/i.test(name) ? 'json' : null
  if (!format) throw validation({ key: 'import.errors.format' }, 'Choose a .csv or .json file')
  const file = format === 'csv' ? readCsv(text) : readJson(text)
  if (!file.rows.length) throw validation({ key: 'import.errors.empty' }, 'The file has no rows to import')
  return file
}
