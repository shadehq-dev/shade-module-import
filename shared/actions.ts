import type { CollectionAction } from '@shadestack/plugin-sdk/shared'

/*
 * The import works on any collection, its own or not (SHADE decision 0005 point 15): its checks name a collection's
 * actions by the slug it is given, `collections.<slug>.read`, `.create` and `.update`, as SHADE's own collection screens
 * do. Every collection's actions are registered, so they type-check here whatever the slug.
 */
declare module '@shadestack/plugin-sdk/shared' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ActionRegistry extends Record<CollectionAction, true> {}
}
