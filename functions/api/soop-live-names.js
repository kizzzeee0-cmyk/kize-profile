import { json } from '../_lib/http.js'

const CACHE_SECONDS = 45
const MAX_IDS = 8

function cleanId(value) {
  const id = String(value || '').trim().toLowerCase()
  return /^[a-z0-9_-]{2,40}$/.test(id) ? id : ''
}

function exactProfile(row, id) {
  const returnedId = cleanId(row?.user_id || row?.bj_id || row?.userId || row?.id || row?.channel_id)
  const name = String(row?.user_nick || row?.nick || row?.user_name || row?.nickname || '').trim()
  return returnedId === id && name && name.length <= 100 ? { soop_id: id, soop_name: name } : null
}

async function getJson(url) {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json, text/plain, */*', 'User-Agent': 'NAMRA-Profile/1.0', Referer: 'https://www.sooplive.com/', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(5000),
      cf: { cacheTtl: 0, cacheEverything: false },
    })
    return response.ok ? await response.json() : null
  } catch { return null }
}

async function lookup(id) {
  const status = new URL('https://st.sooplive.com/api/get_station_status.php')
  status.searchParams.set('szBjId', id)
  const data = await getJson(status.toString())
  const direct = exactProfile(data?.DATA, id)
  if (direct) return direct

  // The existing SOOP user search also accepts account IDs; never accept a name-only match.
  const search = new URL('https://sch.sooplive.com/api.php')
  search.searchParams.set('m', 'searchHistory')
  search.searchParams.set('service', 'list')
  search.searchParams.set('d', id)
  const result = await getJson(search.toString())
  for (const row of Array.isArray(result?.suggest_bj) ? result.suggest_bj : []) {
    const match = exactProfile(row, id)
    if (match) return match
  }
  return null
}

async function cachedLookup(id, requestUrl) {
  const url = new URL(requestUrl)
  url.search = ''
  url.searchParams.set('profile_cache_v1', id)
  const key = new Request(url.toString())
  let cache
  try {
    cache = globalThis.caches?.default
    const hit = await cache?.match(key)
    if (hit) return await hit.json()
  } catch { /* Cache is optional. */ }
  const profile = await lookup(id)
  try {
    await cache?.put(key, json(profile, 200, { 'Cache-Control': 'public, max-age=' + (profile ? CACHE_SECONDS : 20) }))
  } catch { /* A cache error is not a lookup failure. */ }
  return profile
}

export async function onRequestGet({ request }) {
  const raw = new URL(request.url).searchParams.get('ids') || ''
  const parts = raw.split(',')
  const ids = [...new Set(parts.map(cleanId).filter(Boolean))]
  if (!ids.length || parts.length > MAX_IDS || parts.some(part => !cleanId(part))) return json({ error: 'SOOP 아이디는 1~8개까지 조회할 수 있습니다.' }, 400)
  const profiles = []
  for (let i = 0; i < ids.length; i += 4) {
    profiles.push(...await Promise.all(ids.slice(i, i + 4).map(id => cachedLookup(id, request.url))))
  }
  return json({ profiles: profiles.filter(Boolean) })
}
