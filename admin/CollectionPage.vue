<script setup lang="ts">
import type { ImportCheck, ImportIssue, ImportTargetView, ImportView } from '../shared/import'
import { IMPORT_MAX_BYTES } from '../shared/import'

/**
 * Import and export of one collection, at /plugins/import/collection?collection=<slug> (the button on every
 * collection's list; SHADE decision 0005 point 15).
 * - Import: choose a CSV or JSON file and the language of its rows, check it (the dry run: POST
 *   /api/plugins/import/check, nothing written), see per row a new draft, an update of which entry, or what is wrong,
 *   then Import (POST /api/plugins/import/imports), optionally skipping the rows with errors. The file is read here
 *   as UTF-8 and sent as text. The import runs on the worker; its result screen follows it.
 * - Export: every entry as CSV in a chosen language (GET /api/plugins/import/export.csv), which goes back in.
 * What the member may do decides which parts show; the routes check it again.
 */
const { t, te } = useI18n()
const route = useRoute()
const toast = useToast()
const { languages, codes, load, nameOf } = useLanguages()
onMounted(() => void load().catch(() => {}))

const slug = computed(() => String(route.query.collection ?? ''))
const { data: target, error } = await useFetch<ImportTargetView>('/api/plugins/import/collection', { query: computed(() => ({ collection: slug.value })) })
const items = computed(() => target.value?.labels.plural ?? '')
useSeoMeta({ title: () => t('import.pageTitle', { items: items.value }) })

const languageItems = computed(() => codes.value.map(code => ({ value: code, label: nameOf(code) })))

// ─── import ───
const file = ref<{ name: string, text: string } | null>(null)
const language = ref<string | undefined>(undefined)
const check = ref<ImportCheck | null>(null)
const skipErrors = ref(false)
const busy = ref<'read' | 'check' | 'start' | null>(null)

/** The chosen file, read as UTF-8 here: one that isn't, or is over 5 MB, is refused before it is sent. */
async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0] ?? null
  file.value = null
  check.value = null
  if (!picked) return
  if (picked.size > IMPORT_MAX_BYTES) {
    toast.add({ title: t('import.import.checkFailed'), description: t('import.errors.tooLarge', { mb: IMPORT_MAX_BYTES / 1024 / 1024 }), color: 'error' })
    return
  }
  busy.value = 'read'
  try {
    file.value = { name: picked.name, text: new TextDecoder('utf-8', { fatal: true }).decode(await picked.arrayBuffer()) }
  } catch {
    toast.add({ title: t('import.import.checkFailed'), description: t('import.errors.encoding'), color: 'error' })
  } finally {
    busy.value = null
  }
}
watch(language, () => {
  check.value = null
})

/** What the routes take: the collection, the file and the chosen language, and for a run whether to skip the rows with errors. */
function bodyOf(run: boolean) {
  return {
    collection: slug.value,
    name: file.value!.name,
    text: file.value!.text,
    ...(language.value && language.value !== languages.value?.default ? { locale: language.value } : {}),
    ...(run ? { skipErrors: skipErrors.value } : {})
  }
}

async function checkFile() {
  if (!file.value) return
  busy.value = 'check'
  try {
    check.value = await $fetch<ImportCheck>('/api/plugins/import/check', { method: 'POST', body: bodyOf(false) })
    skipErrors.value = false
  } catch (failure) {
    check.value = null
    toast.add({ title: t('import.import.checkFailed'), description: apiErrorMessage(failure), color: 'error' })
  } finally {
    busy.value = null
  }
}

const canStart = computed(() => !!check.value && check.value.totals.create + check.value.totals.update > 0 && (!check.value.totals.error || skipErrors.value))

async function start() {
  busy.value = 'start'
  try {
    const started = await $fetch<ImportView>('/api/plugins/import/imports', { method: 'POST', body: bodyOf(true) })
    await navigateTo({ path: '/plugins/import/result', query: { id: started.id } })
  } catch (failure) {
    toast.add({ title: t('import.import.startFailed'), description: apiErrorMessage(failure), color: 'error' })
  } finally {
    busy.value = null
  }
}

const issueText = (issue: ImportIssue) => {
  const message = issue.key && te(issue.key) ? t(issue.key, issue.params ?? {}) : serverMessage(issue.message)
  return issue.field ? `${issue.field}: ${message}` : message
}

// ─── export ───
const exportLanguage = ref<string | undefined>(undefined)
const exportUrl = computed(() => {
  const query = new URLSearchParams({ collection: slug.value })
  if (exportLanguage.value && exportLanguage.value !== languages.value?.default) query.set('locale', exportLanguage.value)
  return `/api/plugins/import/export.csv?${query.toString()}`
})
</script>

<template>
  <UDashboardPanel id="import-collection">
    <template #header>
      <UDashboardNavbar :title="t('import.pageTitle', { items })">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            :label="t('import.back', { items })"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="outline"
            :to="`/collections/${slug}`"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" :description="apiErrorMessage(error)" />
      <div v-else-if="target" class="flex max-w-4xl flex-col gap-8 text-sm">
        <p v-if="!target.mayImport && !target.mayExport" class="text-muted">
          {{ t('import.nothing', { items: items.toLowerCase() }) }}
        </p>

        <section v-if="target.mayImport" class="flex flex-col gap-4" aria-labelledby="import-heading" data-testid="import-section">
          <div class="flex flex-col gap-1">
            <h2 id="import-heading" class="text-base font-semibold text-highlighted">
              {{ t('import.import.title', { items }) }}
            </h2>
            <p class="text-muted">
              {{ t('import.import.intro') }}
            </p>
          </div>
          <div class="flex flex-wrap items-end gap-3">
            <div class="flex min-w-64 flex-1 flex-col gap-1">
              <label for="import-file" class="font-medium text-default">{{ t('import.import.file') }}</label>
              <input
                id="import-file"
                type="file"
                accept=".csv,.json,text/csv,application/json"
                aria-describedby="import-file-help"
                class="block w-full text-sm file:me-3 file:rounded-full file:border-0 file:bg-elevated file:px-3 file:py-1.5 file:text-default"
                data-testid="import-file"
                @change="chosen"
              >
              <p id="import-file-help" class="text-muted">
                {{ t('import.import.fileHelp') }}
              </p>
            </div>
            <UFormField
              v-if="languageItems.length > 1"
              :label="t('import.import.language')"
              :help="t('import.import.languageHelp')"
              name="language"
            >
              <USelect
                :model-value="language ?? languages?.default"
                :items="languageItems"
                value-key="value"
                class="min-w-40"
                data-testid="import-language"
                @update:model-value="language = $event as string"
              />
            </UFormField>
          </div>
          <div>
            <UButton
              :label="busy === 'check' ? t('import.import.checking') : t('import.import.check')"
              icon="i-lucide-list-checks"
              color="neutral"
              variant="outline"
              :loading="busy === 'check' || busy === 'read'"
              :disabled="!file || !!busy"
              data-testid="import-check"
              @click="checkFile"
            />
          </div>

          <template v-if="check">
            <p role="status" class="font-medium text-highlighted" data-testid="import-summary">
              {{ t('import.import.summary', check.totals) }}
            </p>
            <UAlert
              v-if="check.ignoredColumns.length"
              color="warning"
              variant="subtle"
              icon="i-lucide-columns-3"
              :title="t('import.import.ignored')"
              :description="check.ignoredColumns.map(item => item.reason === 'unknown' ? t('import.import.ignoredUnknown', { column: item.column }) : t('import.import.ignoredNested', { column: item.column })).join(', ')"
              data-testid="import-ignored"
            />
            <div class="max-h-96 overflow-auto rounded-xl border border-default">
              <table class="w-full text-start text-sm" data-testid="import-rows">
                <caption class="sr-only">
                  {{ t('import.import.rows') }}
                </caption>
                <thead class="sticky top-0 bg-elevated">
                  <tr>
                    <th scope="col" class="px-3 py-2 text-start font-medium">
                      {{ t('import.import.columns.row') }}
                    </th>
                    <th scope="col" class="px-3 py-2 text-start font-medium">
                      {{ t('import.import.columns.result') }}
                    </th>
                    <th scope="col" class="px-3 py-2 text-start font-medium">
                      {{ t('import.import.columns.details') }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in check.rows" :key="row.row" class="border-t border-default align-top">
                    <th scope="row" class="px-3 py-2 text-start font-normal tabular-nums">
                      {{ row.row }}
                    </th>
                    <td class="px-3 py-2">
                      <UBadge
                        :label="t(`import.import.${row.action}`)"
                        :icon="row.action === 'error' ? 'i-lucide-circle-x' : row.action === 'update' ? 'i-lucide-pencil' : 'i-lucide-plus'"
                        color="neutral"
                        variant="subtle"
                        size="sm"
                      />
                    </td>
                    <td class="px-3 py-2">
                      <ul v-if="row.action === 'error'" class="flex flex-col gap-0.5 text-error">
                        <li v-for="(issue, index) in row.issues" :key="index">
                          {{ issueText(issue) }}
                        </li>
                      </ul>
                      <template v-else-if="row.action === 'update'">
                        <NuxtLink :to="`/collections/${slug}/${row.entry.id}`" target="_blank" class="text-highlighted hover:underline">
                          {{ t('import.import.updates', { title: row.entry.title ?? t('import.import.untitled') }) }}
                        </NuxtLink>
                      </template>
                      <template v-else>
                        {{ row.title ?? t('import.import.untitled') }}
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <UCheckbox
              v-if="check.totals.error"
              v-model="skipErrors"
              :label="t('import.import.skipErrors')"
              :description="t('import.import.skipHelp')"
              data-testid="import-skip"
            />
            <div>
              <UButton
                :label="busy === 'start' ? t('import.import.starting') : t('import.import.start')"
                icon="i-lucide-upload"
                :loading="busy === 'start'"
                :disabled="!canStart || !!busy"
                data-testid="import-start"
                @click="start"
              />
            </div>
          </template>
        </section>

        <section v-if="target.mayExport" class="flex flex-col gap-4" aria-labelledby="export-heading" data-testid="export-section">
          <div class="flex flex-col gap-1">
            <h2 id="export-heading" class="text-base font-semibold text-highlighted">
              {{ t('import.export.title') }}
            </h2>
            <p class="text-muted">
              {{ t('import.export.intro') }}
            </p>
          </div>
          <div class="flex flex-wrap items-end gap-3">
            <UFormField
              v-if="languageItems.length > 1"
              :label="t('import.export.language')"
              :help="t('import.export.languageHelp')"
              name="exportLanguage"
            >
              <USelect
                :model-value="exportLanguage ?? languages?.default"
                :items="languageItems"
                value-key="value"
                class="min-w-40"
                data-testid="export-language"
                @update:model-value="exportLanguage = $event as string"
              />
            </UFormField>
            <UButton
              :label="t('import.export.download')"
              icon="i-lucide-download"
              color="neutral"
              variant="outline"
              :href="exportUrl"
              download
              external
              data-testid="export-download"
            />
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
