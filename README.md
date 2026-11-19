# Import and export

A SHADE plugin (`import`): a team member imports a CSV or JSON file into one collection, each row a new draft or a new
draft version of the entry it names, after a check of every row; and exports a collection's entries as CSV, in the
dialect the import reads (SHADE decision 0005 point 15). Trusted plugins only. It moved out of SHADE's core in batch E5
(decision 0049: entry import and export are plugins). The instance's own export and import (decision 0003 point 11)
stay in core.

## How it works

- **Where:** a button on every collection's list (the `admin` part's `listActions`) opens
  `/plugins/import/collection?collection=<slug>`: Import for members who may create or update the collection's entries,
  Export for those who may read it. A collection that is a single entry, or has no drafts, is never imported into.
- **The file** (`server/file.ts`): CSV in SHADE's dialect, or JSON, an array of objects; at most 5 MB and 5,000 rows.
  The page reads it as UTF-8 and sends its text; the routes that take it have a body limit of their own (6 MB, SHADE's
  `bodyLimit` for a session route).
- **The dry run** (`checkImport`, `POST /api/plugins/import/check`): columns mapped to the collection's top-level fields
  (SHADE's `fieldFromText` for a CSV cell), relations looked up by slug (`findEntriesBySlug`) and files by name
  (`mediaIdsByFilename`), the entry each row updates found by `id` or slug, every row checked as its save would be
  (`checkEntryWrite`), plus a unique value twice in the file and the entries limit (`roomForEntries`). Nothing is
  written.
- **The run** (`startImport`, `POST /api/plugins/import/imports`): checked again, the rows kept on an `import_runs` row,
  SHADE's member run started (`startMemberRun`, SHADE decision 0050 point 11: only in this session route, for the member
  signed in with the cookie) and the first batch queued. The job `batch` saves 100 rows per job, each as the member
  with their role as it is at that row (`actAsTeamMember`), through `createEntry` or `saveEntry` (note "Imported"). A
  member no longer active stops the import. Its own batching, not SHADE's data migrations: those are registered in code
  and run once per release, not started by a member with a file. A claim (`claimed_at`) rather than a lock, so a worker
  that stops redoes at most one row. Audited as `import.start`; each row as the save it is.
- **The result** (`GET /api/plugins/import/imports/:id`, `…/problems.csv`): for the member who started it and admins.
  Deleted 30 days after it ended (retention kind `import.imports`).
- **The export** (`GET /api/plugins/import/export.csv?collection=<slug>&locale=<code>`, `server/export.ts`): every
  entry's working copy, `id`, `locale`, then each field one cell holds as the import reads it (SHADE's `fieldToText`),
  the fields the member's role hides left out; in another language only the fields with text per language.
- **Texts:** `admin/locales/{en,nl}.json`, keys under `import.`.

## Tests

- `test/server/import.test.ts` (Postgres, the SDK's test instance with the `import-probe` fixture's collections): the
  dry run per row; drafts and versions; money and yes or no from cells; a language's text; relations and files; the
  member's actions per row and their role as the row runs; an inactive member; no run without a session request; the
  trash and a value twice in the file; skipped and failed rows as CSV; a stopped worker; retention; batches.
- `test/server/export.test.ts`: the CSV and back in unchanged; another language; hidden fields and refusals.
- `test/server/file.test.ts`: CSV and JSON, and the size, row and format limits.
- `e2e/import.spec.ts`: from a collection's list, the check, an import with errors skipped, the result and its CSV;
  the export, back in through the check, and a file over the API's usual 1 MB.

The fixture (`test/testing/fixtures/import-probe`) has its collections' tables generated: `pnpm exec shade-plugin
collections` in its folder, then `npx drizzle-kit generate --config test/testing/fixtures/import-probe/drizzle.config.ts`.

## Licence

Apache-2.0. RG Digital made the name SHADE and its logo. See SHADE's `TRADEMARKS.md`.
