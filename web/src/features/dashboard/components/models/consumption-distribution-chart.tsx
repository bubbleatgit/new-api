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
  AreaChart,
  BarChart3,
  Coins,
  Gauge,
  HeartPulse,
  Percent,
  WalletCards,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'
import {
  CONSUMPTION_DISTRIBUTION_CHART_OPTIONS,
  CONSUMPTION_METRIC_OPTIONS,
  DEFAULT_TIME_GRANULARITY,
} from '@/features/dashboard/constants'
import {
  calculateDashboardStats,
  processChartData,
  safeDivide,
} from '@/features/dashboard/lib'
import type {
  ConsumptionDistributionChartType,
  ConsumptionMetric,
  QuotaDataItem,
} from '@/features/dashboard/types'
import { getPerfMetricsSummary } from '@/features/performance-metrics/api'
import {
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useThemeRadiusPx } from '@/lib/theme-radius'
import type { TimeGranularity } from '@/lib/time'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'

let themeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

interface ConsumptionDistributionChartProps {
  data: QuotaDataItem[]
  loading?: boolean
  timeGranularity?: TimeGranularity
  defaultChartType?: ConsumptionDistributionChartType
  /** Length of the applied filter range; denominators for TPM/RPM. */
  timeRangeMinutes?: number
}

const CHART_TYPE_ICONS: Record<
  ConsumptionDistributionChartType,
  typeof BarChart3
> = {
  bar: BarChart3,
  area: AreaChart,
}

const METRIC_ICONS: Record<ConsumptionMetric, typeof BarChart3> = {
  quota: WalletCards,
  tokens: Coins,
}

// Matches the backend MaxRecentModels bound on the perf summary request.
const PERF_MAX_MODELS = 50
const PERF_MAX_HOURS = 24 * 30

export function ConsumptionDistributionChart(
  props: ConsumptionDistributionChartProps
) {
  const { t, i18n } = useTranslation()
  const { resolvedTheme } = useTheme()
  const { customization } = useThemeCustomization()
  const chartRadius = useThemeRadiusPx(
    '--radius-md',
    `${customization.preset}:${customization.radius}`
  )
  const [chartType, setChartType] = useState<ConsumptionDistributionChartType>(
    props.defaultChartType ?? 'bar'
  )
  const [metric, setMetric] = useState<ConsumptionMetric>('quota')
  const [themeReady, setThemeReady] = useState(false)
  const themeManagerRef = useRef<
    (typeof import('@visactor/vchart'))['ThemeManager'] | null
  >(null)
  const timeGranularity = props.timeGranularity ?? DEFAULT_TIME_GRANULARITY

  useEffect(() => {
    if (props.defaultChartType) setChartType(props.defaultChartType)
  }, [props.defaultChartType])

  useEffect(() => {
    const updateTheme = async () => {
      setThemeReady(false)

      if (!themeManagerPromise) {
        themeManagerPromise = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }

      const ThemeManager = await themeManagerPromise
      themeManagerRef.current = ThemeManager
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      setThemeReady(true)
    }

    updateTheme()
  }, [resolvedTheme])

  const chartData = useMemo(
    () =>
      processChartData(
        props.loading ? [] : props.data,
        timeGranularity,
        t,
        chartRadius,
        metric
      ),
    [props.data, props.loading, timeGranularity, t, chartRadius, metric]
  )
  const spec = chartType === 'bar' ? chartData.spec_line : chartData.spec_area
  const specType = typeof spec?.type === 'string' ? spec.type : chartType
  const chartKey = [
    chartType,
    specType,
    metric,
    props.loading ? 'loading' : 'ready',
    props.data.length,
    resolvedTheme,
    customization.preset,
  ].join('-')

  const stats = useMemo(
    () => calculateDashboardStats(props.loading ? [] : props.data),
    [props.data, props.loading]
  )

  const perfQuery = usePerfSuccessRate({
    enabled: metric === 'tokens' && !props.loading && stats.totalCount > 0,
    data: props.loading ? [] : props.data,
    timeRangeMinutes: props.timeRangeMinutes,
  })

  const isTokens = metric === 'tokens'
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const cacheHitRate =
    stats.totalTokens > 0
      ? (stats.totalCacheReadTokens / stats.totalTokens) * 100
      : Number.NaN
  const minutes = props.timeRangeMinutes || 1
  const formatRate = (value: number) => {
    const rounded = Math.round(value * 10) / 10
    const full = formatNumber(rounded, locale)
    return full.length > 7 ? formatCompactNumber(rounded, locale) : full
  }

  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex w-full flex-col gap-1.5 border-b px-3 py-2 sm:gap-3 sm:px-5 sm:py-3 lg:flex-row lg:items-center lg:justify-between'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='success' size='sm'>
            {isTokens ? <Coins /> : <WalletCards />}
          </IconBadge>
          <div className='text-sm font-semibold'>
            {isTokens ? t('Token Distribution') : t('Quota Distribution')}
          </div>
          <span className='text-muted-foreground text-xs'>
            {t('Total:')}{' '}
            {isTokens
              ? chartData.totalTokensDisplay
              : chartData.totalQuotaDisplay}
          </span>
        </div>

        <div className='flex flex-wrap items-center gap-1.5'>
          <div className='bg-muted/60 inline-flex h-7 overflow-y-hidden rounded-lg border p-0.5 sm:h-8'>
            {CONSUMPTION_METRIC_OPTIONS.map((item) => {
              const Icon = METRIC_ICONS[item.value]
              return (
                <button
                  key={item.value}
                  type='button'
                  onClick={() => setMetric(item.value)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
                    metric === item.value
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon className='size-3.5' />
                  {t(item.labelKey)}
                </button>
              )
            })}
          </div>
          <div className='bg-muted/60 inline-flex h-7 w-full overflow-x-auto rounded-lg border p-0.5 sm:h-8 sm:w-auto'>
            {CONSUMPTION_DISTRIBUTION_CHART_OPTIONS.map((item) => {
              const Icon = CHART_TYPE_ICONS[item.value]
              return (
                <button
                  key={item.value}
                  type='button'
                  onClick={() => setChartType(item.value)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
                    chartType === item.value
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon className='size-3.5' />
                  {t(item.labelKey)}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {isTokens && (
        <div className='flex flex-wrap items-center gap-x-5 gap-y-2 border-b px-3 py-2 sm:px-5'>
          <TokenMetricItem
            icon={Percent}
            label={t('Cache hit rate')}
            value={formatUptimePct(cacheHitRate)}
          />
          <TokenMetricItem
            icon={HeartPulse}
            label={t('Success rate')}
            value={
              props.loading || perfQuery.loading
                ? undefined
                : formatUptimePct(perfQuery.successRate)
            }
            valueClassName={getSuccessRateTextClass(perfQuery.successRate)}
          />
          <TokenMetricItem
            icon={Zap}
            label={t('Average TPM')}
            value={formatRate(safeDivide(stats.totalTokens, minutes, 1))}
          />
          <TokenMetricItem
            icon={Gauge}
            label={t('Average RPM')}
            value={formatRate(safeDivide(stats.totalCount, minutes, 1))}
          />
        </div>
      )}

      <div className='h-[300px] p-1.5 sm:h-96 sm:p-2'>
        {themeReady && spec && (
          <VChart
            key={chartKey}
            spec={{
              ...spec,
              theme: resolvedTheme === 'dark' ? 'dark' : 'light',
              background: 'transparent',
            }}
            option={VCHART_OPTION}
          />
        )}
      </div>
    </div>
  )
}

// Fetches the per-model success rates for the models in the filtered data and
// weights them by request count, so the health figure matches the applied
// filters instead of showing the global average.
function usePerfSuccessRate(options: {
  enabled: boolean
  data: QuotaDataItem[]
  timeRangeMinutes?: number
}) {
  const models = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of options.data) {
      const name = item.model_name
      if (!name) continue
      counts.set(name, (counts.get(name) ?? 0) + (Number(item.count) || 0))
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, PERF_MAX_MODELS)
      .map(([name]) => name)
  }, [options.data])

  const hours = Math.min(
    PERF_MAX_HOURS,
    Math.max(1, Math.ceil((options.timeRangeMinutes ?? 1440) / 60))
  )

  const query = useQuery({
    queryKey: ['perf-metrics-summary', hours, models],
    queryFn: async () =>
      requireServerSuccess(await getPerfMetricsSummary(hours, models)),
    enabled: options.enabled && models.length > 0,
    staleTime: 60 * 1000,
    retry: false,
  })

  const successRate = useMemo(() => {
    if (query.data?.data.summary == null) return Number.NaN
    const perfModels = query.data.data.models ?? []
    if (perfModels.length === 0) {
      return query.data.data.summary.success_rate
    }
    const byName = new Map(perfModels.map((m) => [m.model_name, m]))
    let weighted = 0
    let weight = 0
    for (const item of options.data) {
      const perf = byName.get(item.model_name ?? '')
      if (!perf) continue
      const count = Number(item.count) || 0
      weighted += perf.success_rate * count
      weight += count
    }
    if (weight === 0) return query.data.data.summary.success_rate
    return weighted / weight
  }, [query.data, options.data])

  return {
    loading: query.isLoading && options.enabled,
    successRate,
  }
}

function TokenMetricItem(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string | undefined
  valueClassName?: string
}) {
  const Icon = props.icon
  return (
    <div className='flex items-center gap-1.5'>
      <IconBadge tone='info' size='xs'>
        <Icon />
      </IconBadge>
      <span className='text-muted-foreground text-[11px]'>{props.label}</span>
      {props.value === undefined ? (
        <Skeleton className='h-3.5 w-12' />
      ) : (
        <span
          className={cn(
            'font-mono text-xs font-semibold tabular-nums',
            props.valueClassName
          )}
        >
          {props.value}
        </span>
      )}
    </div>
  )
}
