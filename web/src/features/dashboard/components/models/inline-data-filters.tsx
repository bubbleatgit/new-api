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
import { Boxes, Network } from 'lucide-react'
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { ComboboxInput } from '@/components/ui/combobox-input'
import { getChannels } from '@/features/channels/api'
import type { DashboardFilters } from '@/features/dashboard/types'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { requireServerSuccess } from '@/lib/server-error-message'

interface InlineDataFiltersProps {
  filters: DashboardFilters
  // Every chart on the models section re-fetches when these change.
  onFilterChange: (filters: DashboardFilters) => void
  isAdmin: boolean
}

/**
 * Always-visible model/channel dropdowns for the model analytics section.
 * Unlike the filter dialog they apply immediately, so the stat cards, the
 * consumption distribution, the model charts and the channel usage panel all
 * share one live selection.
 */
export function InlineDataFilters(props: InlineDataFiltersProps) {
  const { t } = useTranslation()
  const { models: pricingModels } = usePricingData()

  const modelOptions = useMemo(() => {
    const names = [
      ...new Set(pricingModels.map((model) => model.model_name)),
    ].sort()
    return [
      { value: '', label: t('All models') },
      ...names.map((name) => ({ value: name, label: name })),
    ]
  }, [pricingModels, t])

  const channelsQuery = useQuery({
    queryKey: ['dashboard-channel-options'],
    queryFn: async () => {
      const res = await getChannels({ p: 1, page_size: 1000, id_sort: true })
      return requireServerSuccess(res).data?.items ?? []
    },
    enabled: props.isAdmin,
    staleTime: 5 * 60 * 1000,
  })
  const channelOptions = useMemo(
    () => [
      { value: '', label: t('All channels') },
      ...(channelsQuery.data ?? []).map((channel) => ({
        value: String(channel.id),
        label: channel.name
          ? `#${channel.id} ${channel.name}`
          : `#${channel.id}`,
      })),
    ],
    [channelsQuery.data, t]
  )

  const setFilter = (patch: Partial<DashboardFilters>) => {
    props.onFilterChange({ ...props.filters, ...patch })
  }

  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      <div className='bg-muted/40 flex items-center rounded-md border'>
        <Boxes className='text-muted-foreground pointer-events-none ml-2 size-3.5' />
        <ComboboxInput
          options={modelOptions}
          value={props.filters.model_name ?? ''}
          onValueChange={(value) =>
            setFilter({ model_name: value || undefined })
          }
          placeholder={t('Filter by model name')}
          allowCustomValue
          aria-label={t('Model')}
          popupClassName='min-w-56'
          className='h-8 w-36 border-0 bg-transparent text-xs focus-visible:ring-0 sm:w-48'
        />
      </div>
      {props.isAdmin && (
        <div className='bg-muted/40 flex items-center rounded-md border'>
          <Network className='text-muted-foreground pointer-events-none ml-2 size-3.5' />
          <ComboboxInput
            options={channelOptions}
            value={props.filters.channel_id
              ? String(props.filters.channel_id)
              : ''}
            onValueChange={(value) =>
              setFilter({ channel_id: value ? Number(value) : undefined })
            }
            placeholder={t('Select channel')}
            aria-label={t('Channel')}
            popupClassName='min-w-56'
            className='h-8 w-36 border-0 bg-transparent text-xs focus-visible:ring-0 sm:w-48'
          />
        </div>
      )}
    </div>
  )
}
