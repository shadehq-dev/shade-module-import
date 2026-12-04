import { defineModule } from '@shadestack/module-sdk/server'
import { defineCollection } from '@shadestack/module-sdk/shared'
import { collectionTables } from './server/collections.generated.sql.ts'

/**
 * A fixture of the import module's tests: collections to import into, with drafts, a unique slug, text per language,
 * a date, money, an image and a relation (`posts`), the posts' categories, and one without drafts (`notes`). No
 * instance ever has it. Its tables: `pnpm exec shade-module collections` here, then `drizzle-kit generate`.
 */
export const categories = defineCollection({
  slug: 'import-probe-categories',
  labels: { singular: 'Category', plural: 'Categories' },
  titleField: 'name',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 200 },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'name' }
  ],
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'] }
})

export const posts = defineCollection({
  slug: 'import-probe-posts',
  labels: { singular: 'Post', plural: 'Posts' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title' },
    { kind: 'date', name: 'date', label: 'Date' },
    { kind: 'textarea', name: 'excerpt', label: 'Summary', maxLength: 300 },
    { kind: 'money', name: 'price', label: 'Price' },
    { kind: 'toggle', name: 'featured', label: 'Featured' },
    { kind: 'image', name: 'image', label: 'Image' },
    { kind: 'relation', name: 'category', label: 'Category', to: 'import-probe-categories' },
    { kind: 'richtext', name: 'body', label: 'Text' }
  ],
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'] }
})

export const notes = defineCollection({
  slug: 'import-probe-notes',
  labels: { singular: 'Note', plural: 'Notes' },
  titleField: 'title',
  drafts: false,
  fields: [{ kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 }],
  access: { editor: ['read', 'create', 'update', 'delete'] }
})

export const POSTS = posts.slug
export const CATEGORIES = categories.slug
export const NOTES = notes.slug

export default defineModule({
  name: 'import-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: collections for the import plugin\'s tests.',
  db: { tables: {}, migrationsFolder: 'migrations', collectionTables },
  collections: [categories, posts, notes]
})
