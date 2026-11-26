<script setup lang="ts">
import type { ImportIssue, ImportView } from '../shared/import'

/**
 * An import's result, at /plugins/import/result?id=<import> (SHADE decision 0008 point 15): how far the job got, what
 * it created, updated or left alone, and the rows it skipped or could not save, with why and as a CSV to correct and
 * import again. Looks again every 2 seconds while it runs. GET /api/plugins/import/imports/:id; only for whoever
 * started it, and admins.
 */
const { t, te } = useI18n()
const route = useRoute()

const id = computed(() => String(route.query.id ?? ''))
const url = computed(() => `/api/plugins/import/imports/${encodeURIComponent(id.value)}`)
const { data, error, refresh } = await useFetch<ImportView>(url)
useSeoMeta({ title: () => data.value ? t('import.import.result.title', { file: data.value.fileName }) : t('import.listAction') })

let looking: ReturnType<typeof setInterval> | undefined
watch(() => data.value?.status === 'running', (running) => {
  clearInterval(looking)
  if (running) looking = setInterval(() => void refresh(), 2000)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(looking))

const counts = computed(() => data.value
  ? [
      { key: 'created', label: t('import.import.result.created'), value: data.value.created },
      { key: 'updated', label: t('import.import.result.updated'), value: data.value.updated },
      { key: 'unchanged', label: t('import.import.result.unchanged'), value: data.value.unchanged },
      { key: 'skipped', label: t('import.import.result.skipped'), value: data.value.skipped },
      { key: 'failed', label: t('import.import.result.failedRows'), value: data.value.failed }
    ]
  : [])

const issueText = (issue: ImportIssue) => {
  const message = issue.key && te(issue.key) ? t(issue.key, issue.params ?? {}) : serverMessage(issue.message)
  return issue.field ? `${issue.field}: ${message}` : message
}
</script>

<template>
  <UDashboardPanel id="import-result">
    <template #header>
      <UDashboardNavbar :title="data ? t('import.import.result.title', { file: data.fileName }) : t('import.listAction')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template v-if="data" #right>
          <UButton
            :label="t('import.back', { items: data.collectionName })"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="outline"
            :to="`/collections/${data.collection}`"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" :description="apiErrorMessage(error)">
        <template #actions>
          <UButton :label="t('import.retry')" color="neutral" variant="outline" size="sm" @click="refresh()" />
        </template>
      </UAlert>
      <div v-else-if="data" class="flex max-w-3xl flex-col gap-6 text-sm" data-testid="import-result">
        <section class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <UBadge
              :label="data.status === 'running' ? t('import.import.result.running', { done: data.done, total: data.total }) : data.status === 'done' ? t('import.import.result.done') : t('import.import.result.failed')"
              :icon="data.status === 'running' ? 'i-lucide-loader' : data.status === 'done' ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
              color="neutral"
              variant="subtle"
              data-testid="import-status"
            />
            <span v-if="data.createdBy" class="text-muted">{{ t('import.import.result.startedBy', { name: data.createdBy.name }) }}</span>
          </div>
          <UProgress
            :model-value="data.done"
            :max="Math.max(data.total, 1)"
            size="sm"
            :color="data.status === 'failed' ? 'error' : data.status === 'done' ? 'success' : 'info'"
            :get-value-label="() => t('import.import.result.progress')"
          />
          <p role="status" class="text-muted" data-testid="import-progress">
            {{ t('import.import.result.running', { done: data.done, total: data.total }) }}
          </p>
          <UAlert
            v-if="data.error"
            color="error"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :description="data.error"
          />
        </section>

        <dl class="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-5" data-testid="import-counts">
          <div v-for="count in counts" :key="count.key" class="flex flex-col">
            <dt class="text-muted">
              {{ count.label }}
            </dt>
            <dd class="text-lg font-semibold tabular-nums text-highlighted" :data-testid="`import-${count.key}`">
              {{ count.value }}
            </dd>
          </div>
        </dl>

        <section class="flex flex-col gap-3">
          <h2 class="font-medium text-highlighted">
            {{ t('import.import.result.problems') }}
          </h2>
          <p v-if="!data.problems.length" class="text-muted">
            {{ t('import.import.result.noProblems') }}
          </p>
          <template v-else>
            <div>
              <UButton
                :label="t('import.import.result.download')"
                icon="i-lucide-download"
                color="neutral"
                variant="outline"
                :href="`${url}/problems.csv`"
                download
                external
                data-testid="import-download"
              />
            </div>
            <div class="overflow-auto rounded-xl border border-default">
              <table class="w-full text-sm" data-testid="import-problems">
                <caption class="sr-only">
                  {{ t('import.import.result.problems') }}
                </caption>
                <thead class="bg-elevated">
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
                  <tr v-for="problem in data.problems" :key="problem.row" class="border-t border-default align-top">
                    <th scope="row" class="px-3 py-2 text-start font-normal tabular-nums">
                      {{ problem.row }}
                    </th>
                    <td class="px-3 py-2">
                      {{ problem.outcome === 'skipped' ? t('import.import.result.skippedRow') : t('import.import.result.failedRow') }}
                    </td>
                    <td class="px-3 py-2">
                      <ul class="flex flex-col gap-0.5">
                        <li v-for="(issue, index) in problem.issues" :key="index">
                          {{ issueText(issue) }}
                        </li>
                      </ul>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
