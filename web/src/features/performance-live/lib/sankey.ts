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
import { getDashboardChartColors } from '@/features/dashboard/lib/charts'

import type { PerfFlowRow } from '../types'

type TFunction = (key: string) => string

export interface PerfSankeyMetrics {
  /** Average TTFT (ms) per model name, when perf data covers it. */
  ttftByModel: Map<string, number>
  /** Cache-read hit rate (0..100) per model name. */
  cacheHitByModel: Map<string, number>
  /** Rolling window length in minutes, for RPM/TPM in tooltips. */
  windowMinutes: number
}

const USER_COLOR = '#5B8FF9'
const CHANNEL_COLOR = '#5AD8A6'

function channelLabel(row: PerfFlowRow, unknownLabel: string) {
  if (row.channel_id === 0) return unknownLabel
  return row.channel_name || `#${row.channel_id}`
}

/**
 * Builds the animated user→model→channel sankey spec for the realtime
 * performance page. Unlike the flow view's sankey this one keeps VChart's
 * default enter/update animations enabled so the polling refresh makes the
 * links visibly re-flow.
 */
export function buildPerfSankeySpec(
  rows: PerfFlowRow[],
  metrics: PerfSankeyMetrics,
  t: TFunction,
  textColor: string
) {
  const unknownLabel = t('Unknown')

  type LinkAcc = { tokens: number; requests: number; cacheRead: number }
  const userToModel = new Map<string, LinkAcc>()
  const modelToChannel = new Map<string, LinkAcc>()
  const modelTotals = new Map<string, LinkAcc>()

  const add = (map: Map<string, LinkAcc>, key: string, row: PerfFlowRow) => {
    const acc = map.get(key) ?? { tokens: 0, requests: 0, cacheRead: 0 }
    acc.tokens += Number(row.token_used) || 0
    acc.requests += Number(row.count) || 0
    acc.cacheRead += Number(row.cache_read_tokens) || 0
    map.set(key, acc)
  }
  for (const row of rows) {
    const username = row.username || t('Unknown')
    const channel = channelLabel(row, unknownLabel)
    add(userToModel, `${username}\u0000${row.model_name}`, row)
    add(modelToChannel, `${row.model_name}\u0000${channel}`, row)
    add(modelTotals, row.model_name, row)
  }

  const usernames = [...new Set(rows.map((row) => row.username || unknownLabel))].sort()
  const models = [...modelTotals.keys()].sort()
  const channels = [
    ...new Set(rows.map((row) => channelLabel(row, unknownLabel))),
  ].sort()
  const modelColorRange = getDashboardChartColors(Math.max(models.length, 1))
  const modelColor = new Map(
    models.map((name, idx) => [name, modelColorRange[idx % modelColorRange.length]])
  )

  const nodes = [
    ...usernames.map((name) => ({
      key: `u:${name}`,
      name,
      kind: 'user',
      color: USER_COLOR,
    })),
    ...models.map((name) => ({
      key: `m:${name}`,
      name,
      kind: 'model',
      color: modelColor.get(name) ?? USER_COLOR,
    })),
    ...channels.map((name) => ({
      key: `c:${name}`,
      name,
      kind: 'channel',
      color: CHANNEL_COLOR,
    })),
  ]

  const linkValues = [] as Array<{
    source: string
    target: string
    value: number
    requests: number
    tokens: number
    sourceColor: string
    targetColor: string
  }>
  for (const [key, acc] of userToModel) {
    const [username, model] = key.split('\u0000')
    linkValues.push({
      source: `u:${username}`,
      target: `m:${model}`,
      value: acc.tokens,
      requests: acc.requests,
      tokens: acc.tokens,
      sourceColor: USER_COLOR,
      targetColor: modelColor.get(model) ?? USER_COLOR,
    })
  }
  for (const [key, acc] of modelToChannel) {
    const [model, channel] = key.split('\u0000')
    linkValues.push({
      source: `m:${model}`,
      target: `c:${channel}`,
      value: acc.tokens,
      requests: acc.requests,
      tokens: acc.tokens,
      sourceColor: modelColor.get(model) ?? USER_COLOR,
      targetColor: CHANNEL_COLOR,
    })
  }

  const formatInt = (value: number) =>
    Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)
  const minutes = Math.max(metrics.windowMinutes, 1)

  return {
    type: 'sankey' as const,
    data: [{ id: 'perfFlow', values: [{ nodes, links: linkValues }] }],
    categoryField: 'name',
    sourceField: 'source',
    targetField: 'target',
    valueField: 'value',
    nodeKey: 'key',
    direction: 'horizontal' as const,
    nodeAlign: 'justify',
    crossNodeAlign: 'middle',
    nodeGap: 14,
    nodeWidth: 14,
    minLinkHeight: 2,
    minNodeHeight: 6,
    legends: { visible: false },
    label: {
      visible: true,
      position: 'outside' as const,
      limit: 200,
      interactive: false,
      style: { fill: textColor, fontSize: 11, fontWeight: 600 },
    },
    node: {
      interactive: true,
      style: {
        fill: (datum: Record<string, unknown>) =>
          String(datum?.color ?? USER_COLOR),
      },
    },
    link: {
      style: {
        fillOpacity: 0.28,
        fill: (datum: Record<string, unknown>) => {
          const source = String(
            (datum as { source?: unknown })?.source ?? ''
          )
          const target = String(
            (datum as { target?: unknown })?.target ?? ''
          )
          const sourceColor = nodes.find((node) => node.key === source)?.color
          const targetColor = nodes.find((node) => node.key === target)?.color
          if (!sourceColor || !targetColor) return sourceColor ?? USER_COLOR
          return {
            gradient: 'linear',
            x0: 0,
            y0: 0,
            x1: 1,
            y1: 0,
            stops: [
              { offset: 0, color: sourceColor },
              { offset: 1, color: targetColor },
            ],
          }
        },
      },
      state: { hover: { fillOpacity: 0.5 } },
    },
    tooltip: {
      mark: {
        content: [
          {
            key: (datum: Record<string, unknown>) =>
              String(datum?.name ?? ''),
            value: (datum: Record<string, unknown>) => {
              const kind = String(datum?.kind ?? '')
              const tokens = Number(datum?.tokens ?? datum?.value) || 0
              const requests = Number(datum?.requests ?? 0) || 0
              if (kind === 'model') {
                const model = String(datum?.name ?? '')
                const ttft = metrics.ttftByModel.get(model)
                const hit = metrics.cacheHitByModel.get(model)
                return `${formatInt(tokens)} ${t('tokens')} · ${formatInt(
                  requests
                )} ${t('Requests')} · TTFT ${
                  ttft === undefined ? '—' : `${ttft}ms`
                } · ${t('Cache hit rate')} ${
                  hit === undefined ? '—' : `${hit.toFixed(1)}%`
                }`
              }
              return `${formatInt(tokens)} ${t('tokens')} · ${formatInt(
                requests
              )} ${t('Requests')} · RPM ${formatInt(requests / minutes)}`
            },
          },
        ],
      },
      dimension: {
        content: [
          {
            key: (datum: Record<string, unknown>) =>
              `${String(datum?.sourceLabel ?? '')} → ${String(
                datum?.targetLabel ?? ''
              )}`,
            value: (datum: Record<string, unknown>) => {
              const tokens = Number(datum?.tokens) || 0
              const requests = Number(datum?.requests) || 0
              return `${formatInt(tokens)} ${t('tokens')} · RPM ${formatInt(
                requests / minutes
              )}`
            },
          },
        ],
      },
    },
    background: { fill: 'transparent' },
    animation: true,
    animationEnter: { type: 'growPointsIn' },
    animationUpdate: { type: 'update', options: { orientation: 'right' } },
  }
}
