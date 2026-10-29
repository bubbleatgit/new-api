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
import { Boxes, Network } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ComboboxInput } from '@/components/ui/combobox-input'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getModelChannelUsage } from '@/features/dashboard/api'
import { getDefaultDays } from '@/features/dashboard/lib'
import type { DashboardFilters, QuotaDataItem } from '@/features/dashboard/types'
import { getSuccessRateTextClass } from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { computeTimeRange } from '@/lib/time'
import { cn } from '@/lib/utils'

interface ModelChannelUsageProps {
  /** Currently filtered quota data; supplies the model options. */
  data: QuotaDataItem[]
  loading?: boolean
  filters?: DashboardFilters
}

export function ModelChannelUsage(props: ModelChannelUsageProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [selectedModel, setSelectedModel] = useState('')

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
  const totalTokens = useMemo(
    () => rows.reduce((sum, row) => sum + (Number(row.token_used) || 0), 0),
    [rows]
  )
  const loading = props.loading || (usageQuery.isLoading && model !== '')

  const formatTokens = (value: number) => {
    const full = formatNumber(value, locale)
    return full.length > 9 ? formatCompactNumber(value, locale) : full
  }

  const channelLabel = (row: (typeof rows)[number]) =>
    row.channel_id === 0
      ? t('Unknown')
      : row.channel_name || `#${row.channel_id}`

  let tableContent: React.ReactNode
  if (loading) {
    tableContent = (
      <div className='space-y-2'>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className='h-8 w-full' />
        ))}
      </div>
    )
  } else if (rows.length === 0) {
    tableContent = (
      <div className='text-muted-foreground py-6 text-center text-xs'>
        {model === ''
          ? t('No data available')
          : t('No channel usage for this model')}
      </div>
    )
  } else {
    tableContent = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Channel')}</TableHead>
            <TableHead className='text-right'>{t('Token Usage')}</TableHead>
            <TableHead className='hidden text-right md:table-cell'>
              {t('Share')}
            </TableHead>
            <TableHead className='text-right'>{t('Call Count')}</TableHead>
            <TableHead className='hidden text-right md:table-cell'>
              {t('Average latency')}
            </TableHead>
            <TableHead className='text-right'>{t('Success rate')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const tokens = Number(row.token_used) || 0
            const share =
              totalTokens > 0 ? (tokens / totalTokens) * 100 : Number.NaN
            const latency = row.avg_use_time_seconds
            const successRate = row.success_rate
            return (
              <TableRow key={row.channel_id}>
                <TableCell className='max-w-48 truncate font-mono text-xs'>
                  <span className='flex items-center gap-1.5'>
                    <Boxes className='text-muted-foreground/60 size-3.5 shrink-0' />
                    {channelLabel(row)}
                  </span>
                </TableCell>
                <TableCell className='text-right font-mono text-xs tabular-nums'>
                  {formatTokens(tokens)}
                </TableCell>
                <TableCell className='hidden text-right font-mono text-xs tabular-nums md:table-cell'>
                  {Number.isFinite(share) ? `${share.toFixed(1)}%` : '—'}
                </TableCell>
                <TableCell className='text-right font-mono text-xs tabular-nums'>
                  {formatNumber(Number(row.count) || 0, locale)}
                </TableCell>
                <TableCell className='hidden text-right font-mono text-xs tabular-nums md:table-cell'>
                  {latency === undefined ? '—' : `${latency.toFixed(1)}s`}
                </TableCell>
                <TableCell
                  className={cn(
                    'text-right font-mono text-xs tabular-nums',
                    successRate !== undefined &&
                      getSuccessRateTextClass(successRate)
                  )}
                >
                  {successRate === undefined
                    ? '—'
                    : `${successRate.toFixed(1)}%`}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    )
  }

  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex w-full flex-col gap-1.5 border-b px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='chart-4' size='sm'>
            <Network />
          </IconBadge>
          <div className='text-sm font-semibold'>
            {t('Model Channel Usage')}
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

      <div className='px-3 py-2 sm:px-5 sm:py-3'>{tableContent}</div>
    </div>
  )
}
