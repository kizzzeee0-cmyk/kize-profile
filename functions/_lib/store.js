import { DATA_PATH, mutateJsonAtomic, readJson, saveJson } from './github.js'

export const TABLES = [
  'site_settings', 'profile', 'profile_stats', 'profile_features', 'social_links',
  'navigation_links', 'milestones', 'archives', 'schedule_categories', 'schedules',
  'site_texts', 'signature_items', 'songs', 'wardrobe_items', 'upbo_people', 'upbo_items', 'upbo_results',
  'upbo_pledges', 'upbo_completions', 'upbo_audit_log', 'weflab_settings', 'weflab_mappings', 'weflab_events', 'weflab_event_keys', 'weflab_presets',
]

const ADMIN_ONLY_TABLES = new Set([
  'upbo_completions', 'upbo_audit_log', 'weflab_settings', 'weflab_mappings', 'weflab_events', 'weflab_event_keys', 'weflab_presets',
])

export function isAllowedTable(table) {
  return TABLES.includes(String(table || ''))
}

// Initialize only stores that predate this feature. An explicitly empty list stays empty.
const INITIAL_PLEDGES = [
  { id: 'initial-pledge-1', title: '커버곡 발매', description: '앨더랜드 공약', sort_order: 1, is_visible: true },
  { id: 'initial-pledge-2', title: '각자 API 똥겜 + 시간 룰렛', description: '엔더런투게더 공약', sort_order: 2, is_visible: true },
  { id: 'initial-pledge-3', title: '4인 종겜 핀볼', description: '엔더런투게더 공약', sort_order: 3, is_visible: true },
]

function normalizeStoreShape(data) {
  if (!Object.prototype.hasOwnProperty.call(data, 'upbo_pledges')) {
    data.upbo_pledges = INITIAL_PLEDGES.map(row => ({ ...row }))
  }
  for (const table of TABLES) if (!Array.isArray(data[table])) data[table] = []
  if (!data.meta || typeof data.meta !== 'object') data.meta = {}
  return data
}

export async function readStore(env) {
  const data = await readJson(env, DATA_PATH)
  return normalizeStoreShape(data)
}

export async function mutateStoreAtomic(env, mutator, message = '[CF-Pages-Skip] Atomic NAMRA store update') {
  return mutateJsonAtomic(env, async data => {
    normalizeStoreShape(data)
    const result = await mutator(data)
    data.meta = {
      ...(data.meta || {}),
      version: 1,
      storage: 'github-json',
      updated_at: new Date().toISOString(),
    }
    return result
  }, DATA_PATH, message)
}

export async function writeStore(env, data, message = '[CF-Pages-Skip] Update NAMRA CMS data') {
  data.meta = {
    ...(data.meta || {}),
    version: 1,
    storage: 'github-json',
    updated_at: new Date().toISOString(),
  }
  return saveJson(env, data, DATA_PATH, message)
}

export function publicStore(data) {
  const output = { meta: { ...(data.meta || {}) } }
  for (const table of TABLES) {
    if (ADMIN_ONLY_TABLES.has(table)) continue
    const rows = Array.isArray(data[table]) ? data[table] : []
    if (table === 'site_settings' || table === 'profile' || table === 'site_texts' || table === 'upbo_results') {
      output[table] = rows
    } else if (table === 'upbo_people') {
      output[table] = rows
        .filter(row => row?.is_visible !== false)
        .map(({ admin_note, admin_note_encrypted, ...row }) => row)
    } else {
      output[table] = rows.filter(row => row?.is_visible !== false)
    }
  }
  return output
}

function cleanValues(values) {
  const output = { ...(values || {}) }
  delete output.id
  delete output.created_at
  delete output.updated_at
  delete output.category
  delete output.__proto__
  return output
}

export function saveRowInStore(data, table, values, id) {
  if (!isAllowedTable(table)) throw Object.assign(new Error('허용되지 않은 데이터 영역입니다.'), { status: 400 })
  const rows = data[table]
  const now = new Date().toISOString()
  const incoming = cleanValues(values)

  if (table === 'upbo_pledges') {
    const title = String(incoming.title || '').trim()
    const description = String(incoming.description || '').trim()
    if (!title || title.length > 200 || description.length > 200) {
      throw Object.assign(new Error('공약 및 벌칙 내용은 필수이며, 내용과 출처는 각각 200자 이내로 입력해 주세요.'), { status: 400 })
    }
    incoming.title = title
    incoming.description = description
    if (!id) incoming.sort_order = Math.max(0, ...rows.map(row => Number(row.sort_order) || 0)) + 1
    else delete incoming.sort_order
  }

  if (id) {
    const index = rows.findIndex(row => String(row.id) === String(id))
    if (index < 0) throw Object.assign(new Error('수정할 항목을 찾지 못했습니다.'), { status: 404 })
    const next = { ...rows[index], ...incoming, id: rows[index].id, updated_at: now }
    rows[index] = next
    if (table === 'upbo_items') {
      data.upbo_results = (data.upbo_results || []).map(result =>
        String(result.item_id || '') === String(next.id)
          ? { ...result, result_label: String(next.name || result.result_label || ''), updated_at: now }
          : result
      )
    }
    return next
  }

  if (table === 'signature_items' && rows.length >= 12) {
    throw Object.assign(new Error('Signature 이미지는 최대 12장까지 등록할 수 있습니다.'), { status: 400 })
  }

  const row = { id: crypto.randomUUID(), ...incoming, created_at: now, updated_at: now }
  rows.push(row)
  return row
}

export function deleteRowInStore(data, table, id) {
  if (!isAllowedTable(table)) throw Object.assign(new Error('허용되지 않은 데이터 영역입니다.'), { status: 400 })
  const before = data[table].length
  data[table] = data[table].filter(row => String(row.id) !== String(id))
  if (data[table].length === before) throw Object.assign(new Error('삭제할 항목을 찾지 못했습니다.'), { status: 404 })

  if (table === 'upbo_people') data.upbo_results = data.upbo_results.filter(row => String(row.person_id) !== String(id))
  if (table === 'upbo_items') data.upbo_results = data.upbo_results.filter(row => String(row.item_id || '') !== String(id))
  if (table === 'schedule_categories') {
    data.schedules = data.schedules.map(row => String(row.category_id) === String(id) ? { ...row, category_id: null } : row)
  }
}
