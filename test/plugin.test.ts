import { fileURLToPath } from 'node:url'
import { checkPluginTexts, validatePlugin } from '@shadestack/plugin-sdk/testing'
import { describe, expect, it } from 'vitest'
import importPlugin from '../plugin.ts'

describe('import manifest', () => {
  it('passes the loader checks, with its routes for signed-in team members, its job and its button on the lists', () => {
    expect(() => validatePlugin(importPlugin)).not.toThrow()
    expect(importPlugin.capabilities).toMatchObject({ http: {}, queue: { queues: { batch: { concurrency: 1 } }, data: { personal: 'none' } } })
    // Every route is a team member's (session), the file's two with a larger body than the API's default.
    expect(importPlugin.server?.routes?.map(route => [route.method, route.path, route.auth ?? 'session', route.bodyLimit ?? null])).toEqual([
      ['GET', '/collection', 'session', null],
      ['POST', '/check', 'session', 6 * 1024 * 1024],
      ['POST', '/imports', 'session', 6 * 1024 * 1024],
      ['GET', '/imports/:id', 'session', null],
      ['GET', '/imports/:id/problems.csv', 'session', null],
      ['GET', '/export.csv', 'session', null]
    ])
    expect(importPlugin.admin?.listActions).toEqual([{ label: 'import.listAction', icon: 'i-lucide-file-up', to: '/plugins/import/collection' }])
  })

  it('has its texts in English and Dutch', () => {
    expect(checkPluginTexts(importPlugin, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
