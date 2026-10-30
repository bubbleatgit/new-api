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
import { Network } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ComboboxInput } from '@/components/ui/combobox-input'
import { IconBadge } from '@/components/ui/icon-badge'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'
import { getDashboardChartColors } from '@/features/dashboard/lib/charts'
import { getModelChannelUsage } from '@/features/dashboard/api'
import { getDefaultDays } from '@/features/dashboard/lib'
import type {
  DashboardFilters,
  ModelChannelUsageItem,
  QuotaDataItem,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { computeTimeRange } from '@/lib/time'
import { VCHART_OPTION } from '@/lib/vchart'

type ChannelMetric = 'tokens' | 'count' | 'latency' | 'success'

const METRIC_OPTIONS: Array<{
  value: ChannelMetric
  labelKey: string
}> = [
  { value: 'tokens', labelKey: 'Token Usage' },
  { value: 'count', labelKey: 'Call Count' },
  { value: 'latency', labelKey: 'Average latency' },
  { value: 'success', labelKey: 'Success rate' },
]

let themeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

interface ModelChannelUsageProps {
  /** Currently filtered quota data; supplies the model options. */
  data: QuotaDataItem[]
  loading?: boolean
  filters?: DashboardFilters
}

export function ModelChannelUsage(props: ModelChannelUsageProps) {
  const { t, i18n } = useTranslation()
  const { resolvedTheme } = useTheme()
  const { customization } = useThemeCustomization()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [selectedModel, setSelectedModel] = useState('')
  const [metric, setMetric] = useState<ChannelMetric>('tokens')
  const [themeReady, setThemeReady] = useState(false)
  const themeManagerRef = useRef<
    (typeof import('@visactor/vchart'))['ThemeManager'] | null
  >(null)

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
    void updateTheme()
  }, [resolvedTheme])

  // Model options from the filtered data, busiest first. The selection falls
  // back to the top model until the user picks one, so the panel always shows
  // something meaningful.
  const modelOptions = useMemo(() => {
    const usage = new Map<string, number>()
    for (const item of props.data) {
      const name = item.model_name
      if (!name) continue
      usage.set(name, (usage.get(name) ?? 0) + (Number(item.token_used) || 0))
    }
    return [...usage.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
  }, [props.data])
  const model =
    selectedModel && modelOptions.includes(selectedModel)
      ? selectedModel
      : (modelOptions[0] ?? '')

  const { start_timestamp, end_timestamp } = useMemo(
    () =>
      computeTimeRange(
        getDefaultDays(props.filters?.time_granularity),
        props.filters?.start_timestamp,
        props.filters?.end_timestamp
      ),
    [props.filters]
  )

  const usageQuery = useQuery({
    queryKey: ['model-channel-usage', start_timestamp, end_timestamp, model],
    queryFn: async () =>
      requireServerSuccess(
        await getModelChannelUsage({
          start_timestamp,
          end_timestamp,
          model_name: model,
        })
      ),
    enabled: model !== '',
    staleTime: 60 * 1000,
    retry: false,
  })

  const rows = useMemo(() => usageQuery.data?.data ?? [], [usageQuery.data])
  const loading = props.loading || (usageQuery.isLoading && model !== '')

  const channelLabel = (row: ModelChannelUsageItem) =>
    row.channel_id === 0
      ? t('Unknown')
      : row.channel_name || `#${row.channel_id}`

  const formatCompact = (value: number) => {
    const full = formatNumber(Math.round(value), locale)
    return full.length > 9 ? formatCompactNumber(value, locale) : full
  }
  const formatMetric = (value: number) => {
    if (metric === 'latency') return `${value.toFixed(1)}s`
    if (metric === 'success') return `${value.toFixed(1)}%`
    return formatCompact(value)
  }

  const spec = useMemo(() => {
    const metricValue = (row: ModelChannelUsageItem): number | undefined => {
      switch (metric) {
        case 'tokens':
          return Number(row.token_used) || 0
        case 'count':
          return Number(row.count) || 0
        case 'latency':
          return row.avg_use_time_seconds
        case 'success':
          return row.success_rate
      }
    }
    const barRows = rows
      .map((row) => ({
        label: channelLabel(row),
        value: metricValue(row),
        raw: row,
      }))
      .filter((row) => row.value !== undefined && row.value >= 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
      .reverse()

    const colorRange = getDashboardChartColors(Math.max(barRows.length, 1))
    return {
      type: 'bar' as const,
      data: [{ id: 'channelUsage', values: barRows }],
      xField: 'value',
      yField: 'label',
      direction: 'horizontal' as const,
      legends: { visible: false },
      color: {
        type: 'ordinal' as const,
        domain: barRows.map((row) => row.label),
        range: colorRange,
      },
      label: {
        visible: true,
        position: 'right' as const,
        formatMethod: (value: number) => formatMetric(value),
        style: { fontSize: 11 },
      },
      axes: [
        { orient: 'left' as const, type: 'band' as const },
        {
          orient: 'bottom' as const,
          type: 'linear' as const,
          label: {
            formatMethod: (value: number) => formatCompact(value),
          },
        },
      ],
      tooltip: {
        mark: {
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.label,
              value: (datum: Record<string, unknown>) =>
                formatMetric(Number(datum?.value) || 0),
            },
          ],
          updateContent: (
            array: Array<{
              key: string
              value: string | number
              datum?: Record<string, unknown>
            }>
          ) => {
            const raw = array[0]?.datum?.raw as
              | ModelChannelUsageItem
              | undefined
            if (raw) {
              array.push(
                {
                  key: t('Token Usage'),
                  value: formatCompact(Number(raw.token_used) || 0),
                },
                {
                  key: t('Call Count'),
                  value: formatNumber(Number(raw.count) || 0, locale),
                },
                {
                  key: t('Average latency'),
                  value:
                    raw.avg_use_time_seconds === undefined
                      ? '—'
                      : `${raw.avg_use_time_seconds.toFixed(1)}s`,
                },
                {
                  key: t('Success rate'),
                  value:
                    raw.success_rate === undefined
                      ? '—'
                      : `${raw.success_rate.toFixed(1)}%`,
                }
              )
            }
            return array
          },
        },
      },
      background: { fill: 'transparent' },
      animation: true,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, metric, t, locale])

  const chartKey = [
    metric,
    model,
    rows.length,
    resolvedTheme,
    customization.preset,
  ].join('-')

  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex w-full flex-col gap-1.5 border-b px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='chart-4' size='sm'>
            <Network />
          </IconBadge>
          <div className='text-sm font-semibold whitespace-nowrap'>
            {t('Model Channel Usage')}
          </div>
          <div className='bg-muted/60 inline-flex h-7 overflow-x-auto rounded-lg border p-0.5 sm:h-8'>
            {METRIC_OPTIONS.map((item) => (
              <button
                key={item.value}
                type='button'
                onClick={() => setMetric(item.value)}
                className={`inline-flex shrink-0 items-center rounded-md px-2.5 text-xs font-medium transition-colors ${
                  metric === item.value
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t(item.labelKey)}
              </button>
            ))}
          </div>
        </div>
        <div className='w-full sm:w-72'>
          <ComboboxInput
            options={modelOptions.map((name) => ({
              value: name,
              label: name,
            }))}
            value={model}
            onValueChange={setSelectedModel}
            placeholder={t('Select a model')}
            aria-label={t('Select a model')}
          />
        </div>
      </div>

      <div className='h-[300px] p-1.5 sm:h-96 sm:p-2'>
        {themeReady && rows.length > 0 && (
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
        {(!loading && rows.length === 0) && (
          <div className='text-muted-foreground flex h-full items-center justify-center text-xs'>
            {model === ''
              ? t('No data available')
              : t('No channel usage for this model')}
          </div>
        )}
      </div>
    </div>
  )
}
