import { useEffect, useMemo, useState } from 'react'
import type { UpboPerson } from '../types'

const REFRESH_MS = 60_000
const BATCH_SIZE = 8

function accountKey(id: string) {
  return id.trim().toLowerCase()
}

// Overlay live public account names by stable SOOP ID, never by nickname.
// Keep the stored name (or the last successful live name) when SOOP is unavailable.
export function useLiveSoopPeople(people: UpboPerson[]) {
  const idsKey = [...new Set(people.map(person => accountKey(person.soop_id)).filter(id => /^[a-z0-9_-]{2,40}$/.test(id)))].sort().join(',')
  const [names, setNames] = useState<Map<string, string>>(() => new Map())

  useEffect(() => {
    if (!idsKey) return
    const ids = idsKey.split(',')
    const controller = new AbortController()
    let refreshing = false

    async function refresh() {
      if (refreshing || document.hidden || controller.signal.aborted) return
      refreshing = true
      try {
        // A limited number of parallel batches avoids bursts against SOOP.
        for (let offset = 0; offset < ids.length; offset += BATCH_SIZE * 2) {
          if (controller.signal.aborted) break
          const batches = [ids.slice(offset, offset + BATCH_SIZE), ids.slice(offset + BATCH_SIZE, offset + BATCH_SIZE * 2)].filter(batch => batch.length)
          await Promise.all(batches.map(async batch => {
            try {
              const query = new URLSearchParams({ ids: batch.join(',') })
              const response = await fetch('/api/soop-live-names?' + query, { cache: 'no-store', signal: controller.signal })
              if (!response.ok) return
              const payload = await response.json() as { profiles?: Array<{ soop_id: string; soop_name: string }> }
              if (controller.signal.aborted || !Array.isArray(payload.profiles)) return
              const updates = payload.profiles.filter(row => batch.includes(row.soop_id) && typeof row.soop_name === 'string' && row.soop_name.trim())
              if (!updates.length) return
              setNames(previous => {
                let next = previous
                for (const row of updates) {
                  if (next.get(row.soop_id) === row.soop_name) continue
                  if (next === previous) next = new Map(previous)
                  next.set(row.soop_id, row.soop_name)
                }
                return next
              })
            } catch {
              // Do not blank names or disturb upbo state on an upstream failure.
            }
          }))
        }
      } finally { refreshing = false }
    }
    const onVisible = () => { if (!document.hidden) void refresh() }
    void refresh()
    const timer = window.setInterval(() => void refresh(), REFRESH_MS)
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [idsKey])

  return useMemo(() => people.map(person => {
    const liveName = names.get(accountKey(person.soop_id))
    return liveName && liveName !== person.soop_name ? { ...person, soop_name: liveName } : person
  }), [people, names])
}
