import { pluginE2eConfig } from '@shadestack/e2e/plugin-config'

// The admin, against SHADE's test instance with this plugin installed as a package (SHADE's e2e/plugin-config.ts), and
// the test fixture's collections to import into.
export default pluginE2eConfig(new URL('..', import.meta.url), { plugins: [new URL('../test/testing/fixtures/import-probe', import.meta.url)] })
