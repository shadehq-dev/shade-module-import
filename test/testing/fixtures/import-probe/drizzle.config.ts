import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config test/testing/fixtures/import-probe/drizzle.config.ts` from the
// plugin's folder (no database needed). Its collections' tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./test/testing/fixtures/import-probe/server/collections.generated.sql.ts'],
  out: './test/testing/fixtures/import-probe/migrations',
  migrations: { table: '__drizzle_migrations_import_probe' },
  strict: true
})
