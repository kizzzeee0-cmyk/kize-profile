import { requireAdmin } from '../../_lib/auth.js'
import { json, errorJson } from '../../_lib/http.js'
import { mutateStoreAtomic, saveRowInStore, deleteRowInStore } from '../../_lib/store.js'
import { appendUpboAudit, completeAllUpbo, completeUpbo, ensureUpboOperationalData, markUpboUpdated, undoCompletion } from '../../_lib/upbo.js'
import { encryptSecret } from '../../_lib/secret.js'

export async function onRequestPost({ request, env }) {
  const session = await requireAdmin(request, env)
  if (!session) return json({ error: '로그인이 필요합니다.' }, 401)

  try {
    const body = await request.json().catch(() => ({}))
    const action = String(body.action || '')

    if (action === 'adjust_quantities') {
      const changes = body.changes
      if (!Array.isArray(changes) || !changes.length || changes.length > 200 || changes.some(change => !change?.person_id || !change?.item_id || ![1, -1].includes(change.delta))) {
        return json({ error: '수량 변경 요청이 올바르지 않습니다.' }, 400)
      }
      const atomic = await mutateStoreAtomic(env, data => {
        ensureUpboOperationalData(data)
        const audit = []
        const now = new Date().toISOString()
        for (const change of changes) {
          const person = data.upbo_people.find(row => String(row.id) === String(change.person_id))
          const item = data.upbo_items.find(row => String(row.id) === String(change.item_id))
          if (!person || !item) throw Object.assign(new Error('시청자 또는 업보 항목을 찾지 못했습니다.'), { status: 404 })
          const existing = data.upbo_results.find(row => String(row.person_id) === String(person.id) && (String(row.item_id || '') === String(item.id) || (!row.item_id && row.result_label === item.name)))
          const before = Math.max(0, Number(existing?.quantity || 0))
          const quantity = Math.max(0, before + change.delta)
          if (quantity === before) continue
          let resultId = existing?.id
          if (quantity === 0 && existing) {
            deleteRowInStore(data, 'upbo_results', existing.id)
          } else {
            const row = saveRowInStore(data, 'upbo_results', {
              person_id: person.id, item_id: item.id, result_label: item.name,
              quantity, note: existing?.note || '', sort_order: item.sort_order,
            }, existing?.id)
            resultId = row.id
          }
          audit.push(appendUpboAudit(data, {
            action: quantity === 0 ? 'manual_delete' : change.delta > 0 ? 'manual_increment' : 'manual_decrement',
            person_id: person.id, item_id: item.id, quantity: quantity - before,
            source: 'admin', detail: { result_id: resultId }, created_at: now,
          }))
        }
        if (audit.length) markUpboUpdated(data, now)
        return { results: data.upbo_results, audit, updatedAt: data.meta?.upbo_updated_at || null }
      }, '[CF-Pages-Skip] Batch adjust upbo quantities')
      return json({ ok: true, ...atomic.result })
    }

    if (action === 'complete') {
      const atomic = await mutateStoreAtomic(env, async data => {
        const completion = completeUpbo(data, body.person_id, body.item_id, body.quantity)
        const response = { ...completion }
        completion.person_name_encrypted = await encryptSecret(env, completion.person_name || '')
        completion.person_soop_id_encrypted = await encryptSecret(env, completion.person_soop_id || '')
        delete completion.person_name
        delete completion.person_soop_id
        return response
      }, '[CF-Pages-Skip] Complete upbo delivery')
      return json({ ok: true, completion: atomic.result })
    }

    if (action === 'complete_all') {
      const atomic = await mutateStoreAtomic(env, async data => {
        const completions = completeAllUpbo(data, body.person_id, body.expected_results)
        const responses = []
        for (const completion of completions) {
          responses.push({ ...completion })
          completion.person_name_encrypted = await encryptSecret(env, completion.person_name || '')
          completion.person_soop_id_encrypted = await encryptSecret(env, completion.person_soop_id || '')
          delete completion.person_name
          delete completion.person_soop_id
        }
        return responses
      }, '[CF-Pages-Skip] Complete all pending upbo for viewer')
      return json({ ok: true, completions: atomic.result })
    }

    if (action === 'undo_completion') {
      const atomic = await mutateStoreAtomic(env, data => undoCompletion(data, body.completion_id), '[CF-Pages-Skip] Undo upbo completion')
      return json({ ok: true, completion: atomic.result })
    }

    if (action === 'save_admin_note') {
      const atomic = await mutateStoreAtomic(env, async data => {
        ensureUpboOperationalData(data)
        const person = data.upbo_people.find(row => String(row.id) === String(body.person_id || ''))
        if (!person) throw Object.assign(new Error('시청자를 찾지 못했습니다.'), { status: 404 })
        const note = String(body.note || '')
        person.admin_note_encrypted = note ? await encryptSecret(env, note) : ''
        delete person.admin_note
        person.updated_at = new Date().toISOString()
        markUpboUpdated(data, person.updated_at)
        return { id: person.id, admin_note: note }
      }, '[CF-Pages-Skip] Save private upbo viewer note')
      return json({ ok: true, person: atomic.result })
    }

    return json({ error: '지원하지 않는 작업입니다.' }, 400)
  } catch (error) {
    return errorJson(error, Number(error?.status) || 500)
  }
}
