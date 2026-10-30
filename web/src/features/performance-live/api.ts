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
import { api } from '@/lib/api'

import type { PerfFlowRow } from './types'

// Admin: user→model→channel traffic rows, optionally narrowed to one user.
export async function getPerfFlow(params: {
  start_timestamp: number
  end_timestamp: number
  username?: string
}) {
  const res = await api.get<{
    success: boolean
    data?: PerfFlowRow[]
    message?: string
  }>('/api/data/perf-flow', { params })
  return res.data
}

// Regular user: same rows fixed to the caller.
export async function getSelfPerfFlow(params: {
  start_timestamp: number
  end_timestamp: number
}) {
  const res = await api.get<{
    success: boolean
    data?: PerfFlowRow[]
    message?: string
  }>('/api/data/perf-flow/self', { params })
  return res.data
}
