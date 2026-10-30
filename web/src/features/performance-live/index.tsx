/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { VChart } from '@visactor/react-vchart'
import {
  Activity,
  Database,
  Gauge,
  Timer,
  User,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ComboboxInput } from '@/components/ui/combobox-input'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { SectionPageLayout } from '@/components/layout'
import { useTheme } from '@/context/theme-provider'
import { getUserQuotaDataByUsers } from '@/features/dashboard/api'
import { getPerfMetricsSummary } from '@/features/performance-metrics/api'
import { getPerfFlow, getSelfPerfFlow } from '@/features/performance-live/api'
import { buildPerfSankeySpec } from '@/features/performance-live/lib/sankey'
import type {
  PerfFlowRow,
  PerfWindowMinutes,
} from '@/features/performance-live/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'
import { useAuthStore } from '@/stores/auth-store'

// Matches the backend MaxRecentModels bound on the perf summary request.
const PERF_MAX_MODELS = 50
const REFRESH_INTERVAL_MS = 30 * 1000

let themeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

const WINDOW_OPTIONS: Array<{ value: PerfWindowMinutes; labelKey: string }> = [
  { value: 60, labelKey: 'Last 1 hour' },
  { value: 360, labelKey: 'Last 6 hours' },
  { value: 1440, labelKey: 'Last 24 hours' },
]

export function PerformanceLive() {
  const { t, i18n } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const isAdmin = !!(user?.role && user.role >= 10)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const [windowMinutes, setWindowMinutes] = useState<PerfWindowMinutes>(60)
  const [selectedUser, setSelectedUser] = useState('')
  // Rolling "now": advancing it slides the window and re-queries, which is
  // what keeps the view realtime instead of freezing on first load.
  const [nowTs, setNowTs] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = setInterval(
      () => setNowTs(Math.floor(Date.now() / 1000)),
      REFRESH_INTERVAL_MS
    )
    return () => clearInterval(id)
  }, [])

  const { start_timestamp, end_timestamp } = useMemo(
    () => ({ start_timestamp: nowTs - windowMinutes * 60, end_timestamp: nowTs }),
    [nowTs, windowMinutes]
  )

  // Admin-only user picker options: users with traffic in the window.
  const usersQuery = useQuery({
    queryKey: ['perf-live-users', start_timestamp, end_timestamp],
    queryFn: async () => {
      const res = await getUserQuotaDataByUsers({
        start_timestamp,
        end_timestamp,
      })
      return requireServerSuccess(res).data ?? []
    },
    enabled: isAdmin,
    staleTime: REFRESH_INTERVAL_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
  })
  const userOptions = useMemo(() => {
    const totals = new Map<string, number>()
    for (const row of usersQuery.data ?? []) {
      const name = row.username
      if (!name) continue
      totals.set(name, (totals.get(name) ?? 0) + (Number(row.token_used) || 0))
    }
    const names = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)
    return [
      { value: '', label: t('All Users') },
      ...names.map((name) => ({ value: name, label: name })),
    ]
  }, [usersQuery.data, t])
  const username = isAdmin ? selectedUser : ''

  const flowQuery = useQuery({
    queryKey: ['perf-live-flow', start_timestamp, end_timestamp, username],
    queryFn: async () =>
      requireServerSuccess(
        isAdmin
          ? await getPerfFlow({
              start_timestamp,
              end_timestamp,
              ...(username && { username }),
            })
          : await getSelfPerfFlow({ start_timestamp, end_timestamp })
      ),
    staleTime: REFRESH_INTERVAL_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
    retry: false,
  })

  const rows = useMemo(() => flowQuery.data?.data ?? [], [flowQuery.data])

  // Per-model TTFT from perf metrics, request-count weighted overall.
  const models = useMemo(() => {
    const counts = new Map<string, number>()
    for (const row of rows) {
      counts.set(
        row.model_name,
        (counts.get(row.model_name) ?? 0) + (Number(row.count) || 0)
      )
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, PERF_MAX_MODELS)
      .map(([name]) => name)
  }, [rows])

  const perfQuery = useQuery({
    queryKey: [
      'perf-metrics-summary',
      Math.ceil(windowMinutes / 60),
      models,
    ],
    queryFn: async () =>
      requireServerSuccess(
        await getPerfMetricsSummary(Math.ceil(windowMinutes / 60), models)
      ),
    enabled: models.length > 0,
    staleTime: 60 * 1000,
    retry: false,
  })

  const summary = useMemo(() => {
    let tokens = 0
    let requests = 0
    let cacheRead = 0
    for (const row of rows) {
      tokens += Number(row.token_used) || 0
      requests += Number(row.count) || 0
      cacheRead += Number(row.cache_read_tokens) || 0
    }
    const ttftByModel = new Map<string, number>()
    for (const model of perfQuery.data?.data.models ?? []) {
      if (model.avg_ttft_ms > 0) {
        ttftByModel.set(model.model_name, model.avg_ttft_ms)
      }
    }
    let ttftWeighted = 0
    let ttftWeight = 0
    const cacheHitByModel = new Map<string, number>()
    const modelAgg = new Map<string, { tokens: number; cache: number }>()
    for (const row of rows) {
      const acc = modelAgg.get(row.model_name) ?? { tokens: 0, cache: 0 }
      acc.tokens += Number(row.token_used) || 0
      acc.cache += Number(row.cache_read_tokens) || 0
      modelAgg.set(row.model_name, acc)
      const ttft = ttftByModel.get(row.model_name)
      if (ttft !== undefined) {
        ttftWeighted += ttft * (Number(row.count) || 0)
        ttftWeight += Number(row.count) || 0
      }
    }
    for (const [name, acc] of modelAgg) {
      if (acc.tokens > 0) {
        cacheHitByModel.set(name, (acc.cache / acc.tokens) * 100)
      }
    }
    return {
      tpm: tokens / Math.max(windowMinutes, 1),
      rpm: requests / Math.max(windowMinutes, 1),
      ttftMs: ttftWeight > 0 ? ttftWeighted / ttftWeight : Number.NaN,
      cacheHitRate: tokens > 0 ? (cacheRead / tokens) * 100 : Number.NaN,
      ttftByModel,
      cacheHitByModel,
    }
  }, [rows, perfQuery.data, windowMinutes])

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Realtime Performance')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='space-y-3 sm:space-y-4'>
          {/* Controls */}
          <div className='flex flex-wrap items-center justify-between gap-1.5 sm:gap-2'>
            <div className='flex flex-wrap items-center gap-1.5 sm:gap-2'>
              {isAdmin && (
                <div className='bg-muted/40 flex items-center rounded-md border'>
                  <User className='text-muted-foreground pointer-events-none ml-2 size-3.5' />
                  <ComboboxInput
                    options={userOptions}
                    value={selectedUser}
                    onValueChange={setSelectedUser}
                    placeholder={t('All Users')}
                    aria-label={t('Username')}
                    popupClassName='min-w-48'
                    className='h-8 w-40 border-0 bg-transparent text-xs focus-visible:ring-0 sm:w-52'
                  />
                </div>
              )}
            </div>
            <div className='bg-muted/60 inline-flex h-8 overflow-hidden rounded-lg border p-0.5'>
              {WINDOW_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type='button'
                  onClick={() => setWindowMinutes(option.value)}
                  className={cn(
                    'inline-flex shrink-0 items-center rounded-md px-3 text-xs font-medium transition-colors',
                    windowMinutes === option.value
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>
          </div>

          {/* Summary metrics */}
          <div className='overflow-hidden rounded-lg border'>
            <div className='divide-border/60 grid min-w-0 grid-cols-2 divide-x sm:grid-cols-4'>
              <SummaryMetric
                icon={Zap}
                label={t('Average TPM')}
                loading={flowQuery.isLoading}
                value={
                  Number.isFinite(summary.tpm)
                    ? formatCompactNumber(Math.round(summary.tpm), locale)
                    : undefined
                }
              />
              <SummaryMetric
                icon={Gauge}
                label={t('Average RPM')}
                loading={flowQuery.isLoading}
                value={
                  Number.isFinite(summary.rpm)
                    ? formatCompactNumber(Math.round(summary.rpm), locale)
                    : undefined
                }
              />
              <SummaryMetric
                icon={Timer}
                label={t('Time to first token')}
                loading={flowQuery.isLoading || perfQuery.isLoading}
                value={
                  Number.isFinite(summary.ttftMs)
                    ? `${Math.round(summary.ttftMs)}ms`
                    : '—'
                }
              />
              <SummaryMetric
                icon={Database}
                label={t('Cache read hit rate')}
                loading={flowQuery.isLoading}
                value={
                  Number.isFinite(summary.cacheHitRate)
                    ? `${summary.cacheHitRate.toFixed(1)}%`
                    : '—'
                }
              />
            </div>
          </div>

          {/* Sankey */}
          <PerfSankeyCard
            rows={rows}
            summary={summary}
            windowMinutes={windowMinutes}
            loading={flowQuery.isLoading}
          />
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function SummaryMetric(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string | undefined
  loading?: boolean
}) {
  const Icon = props.icon
  return (
    <div className='min-w-0 px-3 py-3'>
      <div className='flex min-w-0 items-center gap-1.5'>
        <IconBadge tone='info' size='xs'>
          <Icon />
        </IconBadge>
        <div className='text-muted-foreground truncate text-xs font-medium tracking-wide uppercase'>
          {props.label}
        </div>
      </div>
      {props.value === undefined || props.loading ? (
        <Skeleton className='mt-2 h-7 w-20' />
      ) : (
        <div className='text-foreground mt-1 truncate font-mono text-xl font-bold tabular-nums'>
          {props.value}
        </div>
      )}
    </div>
  )
}

function PerfSankeyCard(props: {
  rows: PerfFlowRow[]
  summary: {
    ttftByModel: Map<string, number>
    cacheHitByModel: Map<string, number>
  }
  windowMinutes: number
  loading: boolean
}) {
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const [themeReady, setThemeReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    const updateTheme = async () => {
      setThemeReady(false)
      if (!themeManagerPromise) {
        themeManagerPromise = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }
      const ThemeManager = await themeManagerPromise
      if (cancelled) return
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      setThemeReady(true)
    }
    void updateTheme()
    return () => {
      cancelled = true
    }
  }, [resolvedTheme])

  const isDark = resolvedTheme === 'dark'
  const spec = useMemo(
    () =>
      buildPerfSankeySpec(
        props.rows,
        {
          ttftByModel: props.summary.ttftByModel,
          cacheHitByModel: props.summary.cacheHitByModel,
          windowMinutes: props.windowMinutes,
        },
        t,
        isDark ? '#e4e4e7' : '#3f3f46'
      ),
    [props.rows, props.summary, props.windowMinutes, t, isDark]
  )

  const hasData = props.rows.length > 0

  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex items-center gap-2 border-b px-3 py-2 sm:px-5 sm:py-3'>
        <IconBadge tone='success' size='sm'>
          <Activity />
        </IconBadge>
        <div className='text-sm font-semibold'>
          {t('User Model Channel Flow')}
        </div>
      </div>
      <div className='h-[420px] p-1.5 sm:h-[500px] sm:p-2'>
        {themeReady && hasData && (
          <VChart
            key={`${props.rows.length}-${props.windowMinutes}-${isDark}`}
            spec={{
              ...spec,
              theme: isDark ? 'dark' : 'light',
              background: 'transparent',
            }}
            option={VCHART_OPTION}
          />
        )}
        {!props.loading && !hasData && (
          <div className='text-muted-foreground flex h-full items-center justify-center text-xs'>
            {t('No data available')}
          </div>
        )}
        {props.loading && !hasData && <Skeleton className='h-full w-full' />}
      </div>
    </div>
  )
}
