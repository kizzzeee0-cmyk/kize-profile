import { requireAdmin } from '../../_lib/auth.js'
import { json, errorJson } from '../../_lib/http.js'
import { readJson, saveJson } from '../../_lib/github.js'
import { decryptSecret, encryptSecret } from '../../_lib/secret.js'

const MEMORY_PATH = 'private/admin-memory.json'
const ALLOWED_KINDS = new Set(['viewer', 'streamer', 'content', 'other'])

function emptyStore() {
  return { version: 1, notes: [] }
}

function text(value, max = 10000) {
  return String(value ?? '').slice(0, max)
}

function normalizeTimeline(value) {
  if (!Array.isArray(value)) return []
  return value
    .slice(0, 500)
    .map(entry => ({
      id: text(entry?.id || crypto.randomUUID(), 100),
      date: text(entry?.date, 20),
      text: text(entry?.text, 12000),
      created_at: text(entry?.created_at || new Date().toISOString(), 40),
    }))
    .filter(entry => entry.text.trim())
}

function normalizeNote(value, existing = null) {
  const now = new Date().toISOString()
  const tags = Array.isArray(value?.tags)
    ? value.tags.map(tag => text(tag, 50).trim()).filter(Boolean).slice(0, 30)
    : []

  return {
    id: text(existing?.id || value?.id || crypto.randomUUID(), 100),
    title: text(value?.title, 200).trim(),
    kind: ALLOWED_KINDS.has(String(value?.kind)) ? String(value.kind) : 'other',
    first_met_date: text(value?.first_met_date, 20),
    first_met_context: text(value?.first_met_context, 500),
    related_people: text(value?.related_people, 2000),
    related_content: text(value?.related_content, 2000),
    tags,
    body: text(value?.body, 30000),
    important: Boolean(value?.important),
    timeline: normalizeTimeline(value?.timeline),
    created_at: existing?.created_at || text(value?.created_at || now, 40),
    updated_at: now,
  }
}

function isMissing(error) {
  return Number(error?.status) === 404 || /404|not found/i.test(String(error?.message || ''))
}

async function readMemory(env) {
  try {
    const wrapper = await readJson(env, MEMORY_PATH)
    if (!wrapper?.encrypted) return emptyStore()
    const plain = await decryptSecret(env, wrapper.encrypted)
    const parsed = JSON.parse(plain)
    return {
      version: 1,
      notes: Array.isArray(parsed?.notes) ? parsed.notes : [],
    }
  } catch (error) {
    if (isMissing(error)) return emptyStore()
    throw error
  }
}

async function writeMemory(env, store) {
  const plain = JSON.stringify({ version: 1, notes: store.notes || [] })
  const encrypted = await encryptSecret(env, plain)
  await saveJson(env, {
    version: 1,
    algorithm: 'AES-GCM',
    encrypted,
    updated_at: new Date().toISOString(),
  }, MEMORY_PATH, '[CF-Pages-Skip] Update encrypted admin memory')
}

export async function onRequestGet({ request, env }) {
  const session = await requireAdmin(request, env)
  if (!session) return json({ error: '로그인이 필요합니다.' }, 401)

  try {
    const store = await readMemory(env)
    const notes = [...store.notes].sort((a, b) => {
      const important = Number(Boolean(b.important)) - Number(Boolean(a.important))
      if (important) return important
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
    })
    return json({ notes })
  } catch (error) {
    return errorJson(error, Number(error?.status) || 500)
  }
}

export async function onRequestPost({ request, env }) {
  const session = await requireAdmin(request, env)
  if (!session) return json({ error: '로그인이 필요합니다.' }, 401)

  try {
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || '')
    const store = await readMemory(env)

    if (action === 'save') {
      const incoming = body?.note || {}
      const id = text(incoming?.id, 100)
      const index = id ? store.notes.findIndex(note => String(note.id) === id) : -1
      const existing = index >= 0 ? store.notes[index] : null
      const note = normalizeNote(incoming, existing)
      if (!note.title) return json({ error: '이름 또는 제목을 입력해 주세요.' }, 400)

      if (index >= 0) store.notes[index] = note
      else store.notes.push(note)

      await writeMemory(env, store)
      return json({ ok: true, note })
    }

    if (action === 'delete') {
      const id = text(body?.id, 100)
      if (!id) return json({ error: '삭제할 메모 ID가 없습니다.' }, 400)
      const before = store.notes.length
      store.notes = store.notes.filter(note => String(note.id) !== id)
      if (store.notes.length === before) return json({ error: '삭제할 메모를 찾지 못했습니다.' }, 404)
      await writeMemory(env, store)
      return json({ ok: true })
    }

    return json({ error: '지원하지 않는 작업입니다.' }, 400)
  } catch (error) {
    return errorJson(error, Number(error?.status) || 500)
  }
}
