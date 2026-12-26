import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AdminPanel, CrudEditor, FormField, Notice } from '../../components/AdminCommon'
import { AdminSortableList } from '../../components/AdminSortableList'
import { AppIcon } from '../../components/AppIcon'
import { deleteRow, fetchAdminUpboSnapshot, reorderRows, saveRow } from '../../lib/data'
import { advanceSoopProfileImage, liveSoopProfileUrl, primarySoopProfileUrl, soopProfileRefreshKey } from '../../lib/soop'
import { useLiveSoopPeople } from '../../lib/useLiveSoopPeople'
import type { UpboItem, UpboPerson, UpboResult } from '../../types'

type UpboCompletion = {
  id: string
  person_id: string
  person_name: string
  person_soop_id: string
  item_id: string
  item_name: string
  quantity: number
  completed_at: string
  reversed_at?: string | null
  status: 'completed' | 'reversed'
}

type UpboAudit = {
  id: string
  action: string
  person_id?: string | null
  item_id?: string | null
  quantity: number
  source: string
  created_at: string
}

type WeflabSettings = {
  desired_enabled: boolean
  auto_register: boolean
  alert_url_configured: boolean
  receiver_token_configured: boolean
  last_receiver_heartbeat?: string | null
  receiver_monitoring: boolean
  receiver_websocket_connected: boolean
  receiver_state: string
  receiver_error: string
  bridge_version: string
  source_verified: boolean
  last_event_at?: string | null
  last_test_requested_at?: string | null
  last_test_ack_at?: string | null
  preset_refresh_requested_at?: string | null
}

type WeflabPreset = {
  id: string
  roulette_name: string
  items: string[]
  observed_at?: string | null
}

type WeflabMapping = {
  id: string
  roulette_name: string
  source_item_name: string
  aliases?: string[]
  upbo_item_id?: string | null
  enabled: boolean
  quantity: number
  updated_at?: string
}

type WeflabEvent = {
  id: string
  roulette_name: string
  donor_soop_id?: string | null
  donor_display_name?: string | null
  item_name: string
  applied_quantity: number
  status: string
  reason?: string
  received_at: string
}

type WeflabAdminData = {
  settings: WeflabSettings
  presets: WeflabPreset[]
  mappings: WeflabMapping[]
  events: WeflabEvent[]
}

type SoopUserCandidate = {
  soop_id: string
  soop_name: string
  profile_image_url: string
  exact_name?: boolean
}

type QuantityChange = { person_id: string; item_id: string; delta: 1 | -1; name: string; sort_order: number; localId: string }

function previewQuantities(base: UpboResult[], changes: QuantityChange[]) {
  const rows = [...base]
  for (const change of changes) {
    const index = rows.findIndex(row => row.person_id === change.person_id && (String(row.item_id || '') === change.item_id || (!row.item_id && row.result_label === change.name)))
    const current = index >= 0 ? rows[index] : undefined
    const quantity = Math.max(0, Number(current?.quantity || 0) + change.delta)
    if (quantity === 0) {
      if (index >= 0) rows.splice(index, 1)
    } else if (current) {
      rows[index] = { ...current, item_id: change.item_id, result_label: change.name, quantity }
    } else {
      rows.push({ id: change.localId, person_id: change.person_id, item_id: change.item_id, result_label: change.name, quantity, note: '', sort_order: change.sort_order })
    }
  }
  return rows
}

const emptyPerson = { soop_name: '', soop_id: '', profile_image_url: '', note: '', admin_note: '', sort_order: 0, is_visible: true }
const emptyItem = { name: '', note: '', expiry_months: 0, sort_order: 0, is_visible: true }

function cleanSoopId(value: string) {
  return value.replace(/[()（）]/g, '').trim()
}

function formatDate(value?: string | null, withTime = false) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(date).replace(/\. /g, '.').replace(/\.$/, '')
}

function eventStatusLabel(status: string) {
  if (status === 'applied') return '정상 반영'
  if (status === 'unmapped') return '미연결 항목'
  if (status === 'duplicate') return '중복 이벤트'
  if (status === 'excluded') return '제외 항목'
  if (status === 'needs_viewer') return '확인 필요'
  if (status === 'test') return '테스트'
  return '처리 오류'
}

function integrationState(settings?: WeflabSettings | null) {
  if (!settings) return { label: '연결 대기', tone: 'waiting' }
  if (!settings.alert_url_configured || !settings.receiver_token_configured) return { label: '설정 오류', tone: 'error' }
  if (!settings.desired_enabled) return { label: '연결 대기', tone: 'waiting' }
  if (settings.receiver_state === 'reconnecting') return { label: '재연결 시도 중', tone: 'retry' }

  const heartbeat = settings.last_receiver_heartbeat ? new Date(settings.last_receiver_heartbeat).getTime() : 0
  const stale = !heartbeat || Date.now() - heartbeat > 15 * 60 * 1000
  if (stale) return { label: '연결 끊김', tone: 'off' }

  if (settings.source_verified && settings.receiver_monitoring && settings.receiver_websocket_connected) {
    return { label: '정상 수신 중', tone: 'ok' }
  }
  return { label: '연결 대기', tone: 'waiting' }
}

async function postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(payload.error || '요청을 처리하지 못했습니다.')
  return payload
}

function MappingRow(props: {
  rouletteName: string
  sourceItem: string
  items: UpboItem[]
  mapping?: WeflabMapping
  onSaved: () => Promise<void>
}) {
  const { rouletteName, sourceItem, items, mapping, onSaved } = props
  const exact = items.find(item => item.name.trim().toLocaleLowerCase() === sourceItem.trim().toLocaleLowerCase())
  const [enabled, setEnabled] = useState(mapping?.enabled ?? false)
  const [itemId, setItemId] = useState(mapping?.upbo_item_id || exact?.id || '')
  const [aliases, setAliases] = useState((mapping?.aliases || []).join(', '))
  const [quantity, setQuantity] = useState(mapping?.quantity || 1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setEnabled(mapping?.enabled ?? false)
    setItemId(mapping?.upbo_item_id || exact?.id || '')
    setAliases((mapping?.aliases || []).join(', '))
    setQuantity(mapping?.quantity || 1)
  }, [mapping?.id, mapping?.updated_at, exact?.id])

  async function save() {
    setBusy(true); setError(null)
    try {
      await postJson('/api/admin/weflab', {
        action: 'save_mapping',
        id: mapping?.id,
        roulette_name: rouletteName,
        source_item_name: sourceItem,
        upbo_item_id: itemId,
        aliases,
        quantity,
        enabled: enabled && Boolean(itemId),
      })
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : '매핑 저장 실패')
    } finally {
      setBusy(false)
    }
  }

  async function createAndMap() {
    setBusy(true); setError(null)
    try {
      await postJson('/api/admin/weflab', {
        action: 'create_upbo_item_and_map',
        roulette_name: rouletteName,
        source_item_name: sourceItem,
        upbo_item_name: sourceItem,
      })
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : '업보 항목 생성 실패')
    } finally {
      setBusy(false)
    }
  }

  return <div className="weflab-mapping-row">
    <div className="weflab-source-item">
      <strong>{sourceItem}</strong>
      {exact && !mapping && <small>동일 이름 업보 발견 · 연결 제안</small>}
      {error && <small className="error">{error}</small>}
    </div>
    <select value={itemId} onChange={e => setItemId(e.target.value)}>
      <option value="">연결 없음</option>
      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    <input value={aliases} onChange={e => setAliases(e.target.value)} placeholder="별칭, 쉼표로 구분" />
    <input className="weflab-quantity-input" type="number" min="1" max="100" value={quantity} onChange={e => setQuantity(Math.max(1, Number(e.target.value) || 1))} />
    <label className="weflab-toggle"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /><span>자동 등록</span></label>
    <div className="weflab-mapping-actions">
      <button type="button" className="admin-secondary compact" disabled={busy} onClick={() => void createAndMap()}>신규 생성</button>
      <button type="button" className="admin-primary compact" disabled={busy} onClick={() => void save()}>{busy ? '저장 중' : '저장'}</button>
    </div>
  </div>
}

export default function AdminUpboPage() {
  const [tab, setTab] = useState<'manage' | 'weflab' | 'history'>('manage')
  const [storedPeople, setPeople] = useState<UpboPerson[]>([])
  const people = useLiveSoopPeople(storedPeople)
  const [profileRefreshKey, setProfileRefreshKey] = useState(() => soopProfileRefreshKey())
  const [items, setItems] = useState<UpboItem[]>([])
  const [confirmedResults, setResults] = useState<UpboResult[]>([])
  const [pendingChanges, setPendingChanges] = useState<QuantityChange[]>([])
  const queue = useRef<QuantityChange[]>([])
  const savingQuantities = useRef(false)
  const quantityTimer = useRef<number | null>(null)
  const quantityRevision = useRef(0)
  const [recoveringQuantities, setRecoveringQuantities] = useState(false)
  const adjusting = pendingChanges.length > 0 || recoveringQuantities
  const results = useMemo(() => previewQuantities(confirmedResults, pendingChanges), [confirmedResults, pendingChanges])
  const [completions, setCompletions] = useState<UpboCompletion[]>([])
  const [audit, setAudit] = useState<UpboAudit[]>([])
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)
  const [personForm, setPersonForm] = useState<Record<string, any>>(emptyPerson)
  const [soopSearchQuery, setSoopSearchQuery] = useState('')
  const [soopSearchResults, setSoopSearchResults] = useState<SoopUserCandidate[]>([])
  const [soopSearchLoading, setSoopSearchLoading] = useState(false)
  const [soopSearchError, setSoopSearchError] = useState<string | null>(null)
  const [itemForm, setItemForm] = useState<Record<string, any>>(emptyItem)
  const [personId, setPersonId] = useState<string | undefined>()
  const [itemId, setItemId] = useState<string | undefined>()
  const [selectedPersonId, setSelectedPersonId] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [busyItemId, setBusyItemId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notePersonId, setNotePersonId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [completionQty, setCompletionQty] = useState<Record<string, number>>({})
  const [undo, setUndo] = useState<UpboCompletion | null>(null)
  const [pendingRemovalResultId, setPendingRemovalResultId] = useState<string | null>(null)
  const undoTimer = useRef<number | null>(null)

  const [weflab, setWeflab] = useState<WeflabAdminData | null>(null)
  const [alertUrl, setAlertUrl] = useState('')
  const [receiverToken, setReceiverToken] = useState('')
  const [weflabBusy, setWeflabBusy] = useState(false)
  const [weflabError, setWeflabError] = useState<string | null>(null)

  async function load() {
    try {
      const revision = quantityRevision.current
      const snapshot = await fetchAdminUpboSnapshot()
      if (revision !== quantityRevision.current || queue.current.length) return
      const p = snapshot.people
      setPeople(p); setItems(snapshot.items as UpboItem[]); setResults(snapshot.results)
      setCompletions([...(snapshot.completions as UpboCompletion[])].sort((x, y) => String(y.completed_at || '').localeCompare(String(x.completed_at || ''))))
      setAudit([...(snapshot.audit as UpboAudit[])].sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || ''))))
      setLastUpdatedAt(snapshot.updatedAt)
      setSelectedPersonId(current => current && p.some(person => person.id === current) ? current : (p[0]?.id || ''))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : '업보 데이터를 불러오지 못했습니다.')
    }
  }

  async function loadWeflab() {
    try {
      const response = await fetch('/api/admin/weflab?t=' + Date.now(), { credentials: 'include', cache: 'no-store' })
      const payload = await response.json().catch(() => ({})) as WeflabAdminData & { error?: string }
      if (!response.ok) throw new Error(payload.error || '위플랩 연동 정보를 불러오지 못했습니다.')
      setWeflab(payload)
      setWeflabError(null)
    } catch (e) {
      setWeflabError(e instanceof Error ? e.message : '위플랩 연동 정보를 불러오지 못했습니다.')
    }
  }

  useEffect(() => { void load(); void loadWeflab() }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setProfileRefreshKey(current => {
        const next = soopProfileRefreshKey()
        return current === next ? current : next
      })
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (queue.current.length || savingQuantities.current) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => { if (tab === 'weflab') void loadWeflab() }, 15000)
    return () => window.clearInterval(timer)
  }, [tab])

  useEffect(() => () => { if (undoTimer.current) window.clearTimeout(undoTimer.current) }, [])

  useEffect(() => {
    const raw = String(personForm.soop_id || '')
    const clean = cleanSoopId(raw)
    if (raw !== clean) setPersonForm(value => ({ ...value, soop_id: clean }))
  }, [personForm.soop_id])

  const personMap = useMemo(() => new Map(people.map(person => [person.id, person])), [people])
  const itemMap = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  const resultMap = useMemo(() => {
    const map = new Map<string, UpboResult[]>()
    results.filter(row => Number(row.quantity || 0) > 0).forEach(row => map.set(row.person_id, [...(map.get(row.person_id) || []), row]))
    return map
  }, [results])

  const selectedPerson = people.find(person => person.id === selectedPersonId)
  const selectedResults = (resultMap.get(selectedPersonId) || []).sort((a, b) => Number(b.quantity || 0) - Number(a.quantity || 0))

  const selectedTotal = selectedResults.reduce((sum, row) => sum + Number(row.quantity || 0), 0)

  const adminViewerRows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return people
      .map(person => {
        const rows = (resultMap.get(person.id) || []).filter(result => Number(result.quantity || 0) > 0)
        const total = rows.reduce((sum, result) => sum + Number(result.quantity || 0), 0)
        return { person, total }
      })
      .filter(row => !q || row.person.soop_name.toLocaleLowerCase().includes(q) || row.person.soop_id.toLocaleLowerCase().includes(q))
      .sort((a, b) => a.person.sort_order - b.person.sort_order || a.person.soop_name.localeCompare(b.person.soop_name, 'ko'))
  }, [people, resultMap, query])

  const totalByItem = useMemo(() => {
    const totals = new Map<string, { key: string; name: string; quantity: number; sortOrder: number }>()

    for (const result of results) {
      const quantity = Math.max(0, Number(result.quantity || 0))
      if (!quantity) continue

      const linkedItem = result.item_id
        ? itemMap.get(String(result.item_id))
        : items.find(item => item.name === result.result_label)
      const key = linkedItem?.id || 'label:' + String(result.result_label || '업보')
      const current = totals.get(key) || {
        key,
        name: linkedItem?.name || String(result.result_label || '업보'),
        quantity: 0,
        sortOrder: linkedItem?.sort_order ?? 99999,
      }
      current.quantity += quantity
      totals.set(key, current)
    }

    return [...totals.values()]
      .filter(row => row.quantity > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ko'))
  }, [results, items, itemMap])

  async function searchSoopUsers(e?: FormEvent) {
    e?.preventDefault()
    const keyword = soopSearchQuery.trim()
    if (!keyword) {
      setSoopSearchResults([])
      setSoopSearchError('검색할 SOOP 닉네임을 입력해 주세요.')
      return
    }

    setSoopSearchLoading(true)
    setSoopSearchError(null)
    try {
      const response = await fetch('/api/admin/soop-user-search?q=' + encodeURIComponent(keyword), {
        credentials: 'include',
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => ({})) as { results?: SoopUserCandidate[]; error?: string }
      if (!response.ok) throw new Error(payload.error || 'SOOP 계정 검색에 실패했습니다.')
      setSoopSearchResults(Array.isArray(payload.results) ? payload.results : [])
      if (!payload.results?.length) setSoopSearchError('검색 결과가 없습니다. 닉네임을 다시 확인해 주세요.')
    } catch (e) {
      setSoopSearchResults([])
      setSoopSearchError(e instanceof Error ? e.message : 'SOOP 계정 검색에 실패했습니다.')
    } finally {
      setSoopSearchLoading(false)
    }
  }

  function selectSoopUser(candidate: SoopUserCandidate) {
    setPersonId(undefined)
    setPersonForm({
      ...emptyPerson,
      soop_name: candidate.soop_name,
      soop_id: cleanSoopId(candidate.soop_id),
      profile_image_url: candidate.profile_image_url || primarySoopProfileUrl(candidate.soop_id),
      sort_order: people.length + 1,
    })
    setMessage(candidate.soop_name + ' (@' + candidate.soop_id + ') 계정을 선택했습니다. 아래 추가 버튼을 눌러 저장해 주세요.')
    setError(null)
  }

  async function savePerson(e: FormEvent) {
    e.preventDefault(); if (adjusting || busyItemId) return; setBusy(true); setError(null); setMessage(null)
    try {
      const soopId = cleanSoopId(String(personForm.soop_id || ''))
      const saved = await saveRow('upbo_people', {
        ...personForm,
        soop_id: soopId,
        profile_image_url: primarySoopProfileUrl(soopId) || null,
        sort_order: personId ? personForm.sort_order : people.length + 1,
      }, personId)
      setPersonForm(emptyPerson); setPersonId(undefined); setMessage('시청자 정보를 저장했습니다.'); await load()
    } catch (e) { setError(e instanceof Error ? e.message : '시청자 저장 실패') }
    finally { setBusy(false) }
  }

  async function saveItem(e: FormEvent) {
    e.preventDefault(); if (adjusting || busyItemId) return; setBusy(true); setError(null); setMessage(null)
    try {
      await saveRow('upbo_items', {
        ...itemForm,
        name: String(itemForm.name || '').trim(),
        note: '',
        expiry_months: Math.max(0, Number(itemForm.expiry_months) || 0),
        sort_order: itemId ? itemForm.sort_order : items.length + 1,
      }, itemId)
      setItemForm(emptyItem); setItemId(undefined); setMessage('업보 항목을 저장했습니다.'); await load(); await loadWeflab()
    } catch (e) { setError(e instanceof Error ? e.message : '업보 항목 저장 실패') }
    finally { setBusy(false) }
  }

  async function remove(table: 'upbo_people' | 'upbo_items', id: string) {
    if (adjusting || busy || busyItemId) return
    if (!window.confirm(table === 'upbo_people' ? '이 시청자를 삭제하면 연결된 미처리 업보도 함께 삭제됩니다. 삭제하시겠습니까?' : '이 항목을 삭제하면 연결된 미처리 업보도 함께 삭제됩니다. 삭제하시겠습니까?')) return
    setBusy(true)
    try { await deleteRow(table, id); await load(); setMessage(table === 'upbo_people' ? '시청자를 삭제했습니다.' : '업보 항목을 삭제했습니다.') }
    catch (e) { setError(e instanceof Error ? e.message : '삭제 실패') }
    finally { setBusy(false) }
  }

  async function reorderPeople(next: UpboPerson[]) {
    if (adjusting || busyItemId) return
    setBusy(true)
    try { await reorderRows('upbo_people', next.map(row => row.id)); await load() }
    finally { setBusy(false) }
  }

  async function reorderItems(next: UpboItem[]) {
    if (adjusting || busyItemId) return
    setBusy(true)
    try { await reorderRows('upbo_items', next.map(row => row.id)); await load() }
    finally { setBusy(false) }
  }

  function findResult(item: UpboItem) {
    return results.find(result => result.person_id === selectedPersonId && (String(result.item_id || '') === item.id || (!result.item_id && result.result_label === item.name)))
  }

  function scheduleQuantitySave() {
    if (savingQuantities.current || quantityTimer.current !== null) return
    quantityTimer.current = window.setTimeout(() => {
      quantityTimer.current = null
      void flushQuantities()
    }, 180)
  }

  async function flushQuantities() {
    if (savingQuantities.current || !queue.current.length) return
    savingQuantities.current = true
    const batch = queue.current.slice(0, 200)
    try {
      const payload = await postJson<{ results: UpboResult[]; audit: UpboAudit[]; updatedAt: string | null }>('/api/admin/upbo-actions', {
        action: 'adjust_quantities',
        changes: batch.map(({ person_id, item_id, delta }) => ({ person_id, item_id, delta })),
      })
      setResults(payload.results)
      setAudit(current => [...payload.audit.slice().reverse(), ...current].slice(0, 2500))
      setLastUpdatedAt(payload.updatedAt)
      queue.current = queue.current.slice(batch.length)
      setPendingChanges([...queue.current])
      window.dispatchEvent(new Event('namra:data-changed'))
    } catch (e) {
      // A lost response may already have been committed. Do not retry deltas
      // automatically: reconcile with the persisted store to avoid duplicates.
      setRecoveringQuantities(true)
      queue.current = []
      setPendingChanges([])
      quantityRevision.current += 1
      await load()
      setError('업보 저장을 확인하지 못했습니다. 최신 목록을 확인한 뒤 필요한 수량만 다시 조정해 주세요. (' + (e instanceof Error ? e.message : '저장 실패') + ')')
      setRecoveringQuantities(false)
    } finally {
      savingQuantities.current = false
      if (queue.current.length) scheduleQuantitySave()
    }
  }

  function changeQuantity(item: UpboItem, delta: 1 | -1) {
    if (!selectedPersonId || busyItemId || busy || undo || recoveringQuantities) return
    const current = findResult(item)
    if (delta < 0 && Number(current?.quantity || 0) <= 0) return
    setError(null)
    setMessage(null)
    quantityRevision.current += 1
    queue.current = [...queue.current, { person_id: selectedPersonId, item_id: item.id, delta, name: item.name, sort_order: item.sort_order, localId: 'pending-' + crypto.randomUUID() }]
    setPendingChanges([...queue.current])
    scheduleQuantitySave()
  }

  function openNote(person: UpboPerson) {
    setNotePersonId(person.id)
    setNoteDraft(person.admin_note || '')
  }

  async function saveNote(note = noteDraft) {
    if (!notePersonId || adjusting || busyItemId) return
    setBusy(true)
    try {
      await postJson('/api/admin/upbo-actions', { action: 'save_admin_note', person_id: notePersonId, note })
      setNotePersonId(null); setNoteDraft(''); await load()
    } catch (e) { setError(e instanceof Error ? e.message : '메모 저장 실패') }
    finally { setBusy(false) }
  }

  async function complete(result: UpboResult, quantity: number) {
    if (!selectedPersonId || busyItemId || busy || adjusting || undo) return
    const targetItemId = result.item_id || items.find(item => item.name === result.result_label)?.id
    if (!targetItemId) { setError('연결된 업보 항목을 찾지 못했습니다.'); return }
    const fullCompletion = quantity >= Number(result.quantity || 0)
    setBusyItemId(targetItemId)
    try {
      const payload = await postJson<{ completion: UpboCompletion }>('/api/admin/upbo-actions', { action: 'complete', person_id: selectedPersonId, item_id: targetItemId, quantity })
      if (undoTimer.current) window.clearTimeout(undoTimer.current)
      setUndo(payload.completion)
      setPendingRemovalResultId(fullCompletion ? result.id : null)
      undoTimer.current = window.setTimeout(() => {
        setUndo(null)
        setPendingRemovalResultId(null)
        if (fullCompletion) void load()
      }, 5000)
      if (!fullCompletion) await load()
    } catch (e) { setError(e instanceof Error ? e.message : '배송완료 처리 실패') }
    finally { setBusyItemId(null) }
  }

  async function completeAll() {
    if (!selectedPerson || !selectedResults.length || busyItemId || busy || undo || adjusting) return
    const name = selectedPerson.soop_name
    if (!window.confirm(name + '님의 미처리 업보 ' + selectedTotal + '개를 모두 완료 처리할까요?')) return
    setBusyItemId('__complete_all__')
    setMessage(null); setError(null)
    try {
      const payload = await postJson<{ completions: UpboCompletion[] }>('/api/admin/upbo-actions', {
        action: 'complete_all',
        person_id: selectedPerson.id,
        expected_results: selectedResults.map(row => ({ id: row.id, quantity: Number(row.quantity) })),
      })
      await load()
      const total = payload.completions.reduce((sum, row) => sum + Number(row.quantity || 0), 0)
      setMessage(name + '님의 모든 업보 ' + total + '개를 완료 처리했습니다. 완료 · 변경 내역에서 복구할 수 있습니다.')
    } catch (e) {
      await load()
      setError(e instanceof Error ? e.message : '모든 업보 완료 처리 실패')
    } finally { setBusyItemId(null) }
  }

  async function undoCompletion(completion: UpboCompletion) {
    if (busyItemId || busy || adjusting) return
    setBusy(true)
    try {
      await postJson('/api/admin/upbo-actions', { action: 'undo_completion', completion_id: completion.id })
      setUndo(null)
      setPendingRemovalResultId(null)
      if (undoTimer.current) window.clearTimeout(undoTimer.current)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : '완료 복구 실패') }
    finally { setBusy(false) }
  }

  async function weflabAction(body: Record<string, unknown>, success?: string) {
    setWeflabBusy(true); setWeflabError(null)
    try {
      const payload = await postJson<{ token?: string }>('/api/admin/weflab', body)
      if (payload.token) setReceiverToken(payload.token)
      if (success) setMessage(success)
      await loadWeflab(); await load()
    } catch (e) { setWeflabError(e instanceof Error ? e.message : '위플랩 설정 처리 실패') }
    finally { setWeflabBusy(false) }
  }

  const status = integrationState(weflab?.settings)
  const mappingByKey = new Map((weflab?.mappings || []).map(mapping => [mapping.roulette_name + '|||' + mapping.source_item_name, mapping]))

  return <>
    <div className="admin-page-title upbo-admin-page-title">
      <span>UPBO CMS</span><h1>업보 관리</h1><p>수동 업보와 룰렛 자동 수신을 한 곳에서 관리합니다.</p>
      {lastUpdatedAt && <div className="upbo-last-updated admin"><span>마지막 저장</span><strong>{formatDate(lastUpdatedAt)}</strong></div>}
    </div>

    {message && <Notice>{message}</Notice>}{error && <Notice error>{error}</Notice>}
    {adjusting && <div role="status" aria-live="polite" style={{ fontSize: 13, margin: '6px 0', opacity: .8 }}>{recoveringQuantities ? '저장 상태 확인 중...' : '변경된 수량 자동 저장 중...'}</div>}

    {undo && <div className="upbo-undo-toast"><span><strong>{undo.person_name}</strong> · {undo.item_name} × {undo.quantity} 완료 처리</span><button type="button" onClick={() => void undoCompletion(undo)}>실행 취소</button></div>}

    <nav className="upbo-admin-tabs">
      <button type="button" className={tab === 'manage' ? 'active' : ''} onClick={() => setTab('manage')}>업보 관리</button>
      <button type="button" className={tab === 'weflab' ? 'active' : ''} onClick={() => setTab('weflab')}>위플랩 연동</button>
      <button type="button" className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>완료 · 변경 내역</button>
    </nav>

    {tab === 'manage' && <>
      <CrudEditor
        table="upbo_pledges"
        title="누적 공약 및 벌칙"
        description="공개 업보 페이지 상단의 목록입니다. 시청자별 업보와 별도로 관리합니다."
        fields={[
          { key: 'title', label: '공약 및 벌칙 내용', required: true, placeholder: '예: 커버곡 발매' },
          { key: 'description', label: '출처 (선택)', placeholder: '예: 앨더랜드 공약' },
          { key: 'sort_order', label: '순서', type: 'number' },
        ]}
      />
      <section className="upbo-admin-total-strip" aria-label="전체 시청자 업보 항목별 총합">
        <strong>전체 총합</strong>
        <div>
          {totalByItem.length
            ? totalByItem.map(row => <span key={row.key}>{row.name} <b>{row.quantity}개</b></span>)
            : <small>현재 추가된 업보가 없습니다.</small>}
        </div>
      </section>

      <AdminPanel title="시청자 선택 · 업보 추가" description="사이트와 같은 카드 목록에서 시청자를 선택한 뒤 업보를 바로 추가하거나 처리합니다.">
        <div className="upbo-admin-viewer-picker">
          <label className="diary-search upbo-admin-viewer-search">
            <AppIcon name="search" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="시청자 이름 또는 SOOP 아이디 검색" />
          </label>

          {adminViewerRows.length ? <div className="upbo-admin-viewer-grid">
            {adminViewerRows.map(row => <button
              type="button"
              className={'upbo-admin-viewer-card' + (selectedPersonId === row.person.id ? ' selected' : '')}
              key={row.person.id}
              onClick={() => setSelectedPersonId(row.person.id)}
            >
              <span className="upbo-admin-viewer-avatar">
                <img
                  key={row.person.soop_id + ':' + profileRefreshKey}
                  data-profile-index="0"
                  src={liveSoopProfileUrl(row.person.soop_id, profileRefreshKey)}
                  alt=""
                  loading="lazy"
                  onError={e => {
                    void advanceSoopProfileImage(
                      e.currentTarget,
                      row.person.soop_id,
                      row.person.profile_image_url || '',
                      profileRefreshKey,
                    )
                  }}
                />
              </span>
              <strong>{row.person.soop_name}</strong>
              <small>@{row.person.soop_id}</small>
              <em>업보 {row.total}</em>
            </button>)}
          </div> : <p className="admin-empty">검색 조건에 맞는 시청자가 없습니다.</p>}
        </div>

        {selectedPerson && <div className="upbo-admin-selected-viewer">
          <div>
            <span>선택한 시청자</span>
            <strong>{selectedPerson.soop_name}</strong>
            <small>@{selectedPerson.soop_id}</small>
          </div>
          <button type="button" className="admin-secondary compact" onClick={() => openNote(selectedPerson)}>메모 {selectedPerson.admin_note ? '수정' : '작성'}</button>
        </div>}

        {selectedPerson && <div className="upbo-pending-section"><div className="upbo-section-caption"><strong>미처리 업보</strong><span>총 {selectedTotal}개</span><button type="button" className="admin-primary compact" disabled={!selectedResults.length || Boolean(busyItemId) || busy || Boolean(undo) || adjusting} onClick={() => void completeAll()}>{busyItemId === '__complete_all__' ? '처리 중...' : '모든 업보 완료'}</button></div>
          {selectedResults.length ? selectedResults.map(result => {
            const quantity = Number(result.quantity || 0)
            const completionValue = Math.max(1, Math.min(quantity, completionQty[result.id] || 1))
            const waitingRemoval = pendingRemovalResultId === result.id && Boolean(undo)
            return <div className={'upbo-pending-row' + (waitingRemoval ? ' pending-removal' : '')} key={result.id}>
              <strong>{result.result_label}</strong>
              <span className="upbo-pending-quantity">× {quantity}</span>
              {waitingRemoval
                ? <div className="upbo-pending-removal-state"><span>완료됨 · 5초 후 제거</span><button type="button" className="admin-secondary compact" onClick={() => undo && void undoCompletion(undo)}>실행 취소</button></div>
                : <>
                  <button type="button" className="admin-secondary compact" disabled={Boolean(busyItemId) || busy || adjusting || Boolean(undo)} onClick={() => void complete(result, 1)}>1개 완료</button>
                  {quantity > 1 && <button type="button" className="admin-secondary compact" disabled={Boolean(busyItemId) || busy || adjusting || Boolean(undo)} onClick={() => void complete(result, quantity)}>전체 완료</button>}
                  {quantity > 1 && <div className="upbo-partial-complete"><input type="number" min="1" max={quantity} value={completionValue} onChange={e => setCompletionQty(value => ({ ...value, [result.id]: Math.max(1, Math.min(quantity, Number(e.target.value) || 1)) }))}/><button type="button" className="admin-primary compact" disabled={Boolean(busyItemId) || busy || adjusting || Boolean(undo)} onClick={() => void complete(result, completionValue)}>완료</button></div>}
                </>}
            </div>
          }) : <p className="admin-empty">현재 미처리 업보가 없습니다.</p>}
        </div>}

        {selectedPersonId && <div className="upbo-adjustment-section"><div className="upbo-section-caption"><strong>수량 직접 조정</strong><span>누르는 즉시 수량에 반영되고 연속 클릭은 자동으로 묶어 저장됩니다.</span></div><div className="upbo-counter-grid">
          {items.filter(item => item.is_visible !== false).map(item => {
            const existing = findResult(item)
            const quantity = Math.max(0, Number(existing?.quantity || 0))
            return <div className="upbo-counter-card" key={item.id}><div className="upbo-counter-copy"><strong>{item.name}</strong></div><div className="upbo-counter-stepper"><button type="button" disabled={quantity <= 0 || Boolean(busyItemId) || busy || Boolean(undo) || recoveringQuantities} onClick={() => changeQuantity(item, -1)}>−</button><span>{quantity}</span><button type="button" disabled={Boolean(busyItemId) || busy || Boolean(undo) || recoveringQuantities} onClick={() => changeQuantity(item, 1)}>+</button></div></div>
          })}
        </div></div>}
      </AdminPanel>

      <AdminPanel title="SOOP 시청자" description="닉네임만 검색해도 같은 이름을 가진 SOOP 계정을 확인하고 정확한 계정을 선택할 수 있습니다. 관리자 메모는 공개 사이트에 노출되지 않습니다.">
        <div className="soop-user-search-box">
          <form className="soop-user-search-form" onSubmit={searchSoopUsers}>
            <label>
              <AppIcon name="search" />
              <input value={soopSearchQuery} onChange={e => setSoopSearchQuery(e.target.value)} placeholder="SOOP 시청자 이름 검색" />
            </label>
            <button className="admin-primary" type="submit" disabled={soopSearchLoading}>{soopSearchLoading ? '검색 중...' : '검색'}</button>
          </form>
          <small>SOOP 닉네임을 검색하면 동명이인 계정도 함께 표시됩니다. 아이디와 프로필을 확인한 뒤 선택해 주세요.</small>

          {soopSearchError && <div className="soop-user-search-message">{soopSearchError}</div>}
          {soopSearchResults.length > 0 && <div className="soop-user-search-results">
            {soopSearchResults.map(candidate => <button
              type="button"
              className={'soop-user-search-result' + (String(personForm.soop_id || '') === candidate.soop_id ? ' selected' : '')}
              key={candidate.soop_id}
              onClick={() => selectSoopUser(candidate)}
            >
              <span className="soop-user-search-avatar">
                <img
                  src={candidate.profile_image_url || liveSoopProfileUrl(candidate.soop_id, profileRefreshKey)}
                  alt=""
                  loading="lazy"
                  onError={e => {
                    void advanceSoopProfileImage(
                      e.currentTarget,
                      candidate.soop_id,
                      candidate.profile_image_url || '',
                      profileRefreshKey,
                    )
                  }}
                />
              </span>
              <span className="soop-user-search-copy">
                <strong>{candidate.soop_name}</strong>
                <small>@{candidate.soop_id}</small>
              </span>
              {candidate.exact_name && <em>이름 일치</em>}
              <b>선택</b>
            </button>)}
          </div>}
        </div>

        <div className="upbo-admin-people-compact">
          <AdminSortableList rows={people} disabled={busy || adjusting || Boolean(busyItemId)} onReorder={reorderPeople}
            renderMain={row => <div className="upbo-admin-person-copy"><strong className="upbo-admin-person-name">{row.soop_name}</strong><small>@{row.soop_id}</small>{row.admin_note && <em>메모 있음</em>}</div>}
            renderActions={row => <><button type="button" title="메모" onClick={() => openNote(row)}><span>메모</span></button><button type="button" title="수정" onClick={() => { setPersonId(row.id); setPersonForm({ ...row }) }}><AppIcon name="edit" /><span>수정</span></button><button className="danger" type="button" disabled={busy || adjusting || Boolean(busyItemId)} title="삭제" onClick={() => void remove('upbo_people', row.id)}><AppIcon name="trash" /><span>삭제</span></button></>}
          />
        </div>

        {notePersonId && <div className="upbo-note-editor"><strong>{people.find(person => person.id === notePersonId)?.soop_name} 관리자 메모</strong><textarea value={noteDraft} onChange={e => setNoteDraft(e.target.value)} placeholder="공개 사이트에는 보이지 않는 메모입니다." /><div><button className="admin-secondary" type="button" onClick={() => void saveNote('')}>메모 삭제</button><button className="admin-primary" type="button" onClick={() => void saveNote()}>메모 저장</button></div></div>}

        <div className="admin-inline-editor">
          <h3>{personId ? '시청자 수정' : '선택한 시청자 추가'}</h3>
          <form className="admin-form admin-profile-basic-grid" onSubmit={savePerson}>
            <FormField label="SOOP 이름"><input required value={personForm.soop_name || ''} onChange={e => setPersonForm(value => ({ ...value, soop_name: e.target.value }))}/></FormField>
            <FormField label="SOOP 아이디"><input required value={personForm.soop_id || ''} onChange={e => setPersonForm(value => ({ ...value, soop_id: cleanSoopId(e.target.value) }))}/></FormField>
            <FormField label="공개 메모 (선택)"><textarea value={personForm.note || ''} onChange={e => setPersonForm(value => ({ ...value, note: e.target.value }))}/></FormField>
            <FormField label="공개"><input type="checkbox" checked={Boolean(personForm.is_visible)} onChange={e => setPersonForm(value => ({ ...value, is_visible: e.target.checked }))}/></FormField>
            <div className="form-actions"><button className="admin-primary" disabled={busy || adjusting || Boolean(busyItemId)}>{personId ? '수정 저장' : '선택 계정 추가'}</button>{personId && <button className="admin-secondary" type="button" onClick={() => { setPersonId(undefined); setPersonForm(emptyPerson) }}>취소</button>}</div>
          </form>
        </div>
      </AdminPanel>

      <AdminPanel title="업보 항목" description="항목별로 자동 만료 기간을 선택할 수 있습니다. 기간을 사용하지 않는 항목은 기존처럼 계속 유지됩니다. 길게 눌러 드래그하면 순서를 바꿀 수 있습니다.">
        <div className="upbo-item-inline-editor">
          <form className="upbo-item-inline-form" onSubmit={saveItem}>
            <FormField label={itemId ? '항목 이름 수정' : '새 업보 항목'}>
              <input required value={itemForm.name || ''} placeholder="업보 항목 이름" onChange={e => setItemForm(value => ({ ...value, name: e.target.value }))}/>
            </FormField>
            <div className="upbo-item-expiry-controls">
              <label className="upbo-item-expiry-toggle">
                <input
                  type="checkbox"
                  checked={Number(itemForm.expiry_months || 0) > 0}
                  onChange={e => setItemForm(value => ({ ...value, expiry_months: e.target.checked ? Math.max(1, Number(value.expiry_months) || 3) : 0 }))}
                />
                <span>자동 만료</span>
              </label>
              {Number(itemForm.expiry_months || 0) > 0 && <label className="upbo-item-expiry-months">
                <input
                  type="number"
                  min="1"
                  max="36"
                  value={Math.max(1, Number(itemForm.expiry_months) || 3)}
                  onChange={e => setItemForm(value => ({ ...value, expiry_months: Math.max(1, Math.min(36, Number(e.target.value) || 3)) }))}
                />
                <span>개월</span>
              </label>}
            </div>
            <label className="upbo-item-visible-toggle"><input type="checkbox" checked={Boolean(itemForm.is_visible)} onChange={e => setItemForm(value => ({ ...value, is_visible: e.target.checked }))}/><span>사용</span></label>
            <button className="admin-primary compact" disabled={busy || adjusting || Boolean(busyItemId)}>{itemId ? '수정 저장' : '추가'}</button>
            {itemId && <button className="admin-secondary compact" type="button" onClick={() => { setItemId(undefined); setItemForm(emptyItem) }}>취소</button>}
          </form>
        </div>

        <div className="upbo-item-compact-list">
          <AdminSortableList rows={items} disabled={busy || adjusting || Boolean(busyItemId)} onReorder={reorderItems} emptyText="등록된 업보 항목이 없습니다."
            renderMain={row => <div className="upbo-item-chip-name"><strong>{row.name}</strong>{Number(row.expiry_months || 0) > 0 && <small>{row.expiry_months}개월 후 자동 만료</small>}</div>}
            renderActions={row => <>
              <button type="button" title="수정" aria-label={row.name + ' 수정'} onClick={() => { setItemId(row.id); setItemForm({ ...row }) }}><AppIcon name="edit" /></button>
              <button className="danger" type="button" disabled={busy || adjusting || Boolean(busyItemId)} title="삭제" aria-label={row.name + ' 삭제'} onClick={() => void remove('upbo_items', row.id)}><AppIcon name="trash" /></button>
            </>}
          />
        </div>
      </AdminPanel>


    </>}

    {tab === 'weflab' && <>
      {weflabError && <Notice error>{weflabError}</Notice>}
      <AdminPanel title="위플랩 연동 설정" description="실제 수신기 응답과 웹소켓 연결이 확인돼야만 ‘정상 수신 중’으로 표시합니다.">
        {!weflab?.settings.source_verified && <div className="weflab-source-warning">
          <strong>실제 Weflab 데이터 소스 검증 필요</strong>
          <span>사이트 수신 API와 Windows 브리지는 준비되어 있지만, Weflab 원본 웹소켓을 읽는 source adapter가 확인되기 전에는 정상 수신 상태로 표시하지 않습니다.</span>
        </div>}
        <div className="weflab-status-grid">
          <div><span>연동 상태</span><strong className={'weflab-status ' + status.tone}>{status.label}</strong></div>
          <div><span>마지막 이벤트</span><strong>{formatDate(weflab?.settings.last_event_at, true)}</strong></div>
          <div><span>마지막 수신기 확인</span><strong>{formatDate(weflab?.settings.last_receiver_heartbeat, true)}</strong></div>
          <div><span>웹소켓</span><strong>{weflab?.settings.receiver_websocket_connected ? '연결됨' : '확인 안 됨'}</strong></div>
        </div>

        <div className="weflab-settings-form">
          <FormField label="위플랩 후원 알림 URL"><input type="password" value={alertUrl} onChange={e => setAlertUrl(e.target.value)} placeholder={weflab?.settings.alert_url_configured ? '저장됨 · 변경할 때만 새 URL 입력' : 'https://weflab.com/...'} /></FormField>
          <div className="weflab-setting-actions">
            <button className="admin-primary" type="button" disabled={weflabBusy || !alertUrl.trim()} onClick={() => { void weflabAction({ action: 'save_settings', alert_url: alertUrl, auto_register: Boolean(weflab?.settings.auto_register) }, '위플랩 URL을 암호화해 저장했습니다.').then(() => setAlertUrl('')) }}>URL 저장</button>
            <button className="admin-secondary" type="button" disabled={weflabBusy} onClick={() => void weflabAction({ action: 'rotate_receiver_token' }, '수신기 인증키를 새로 발급했습니다.')}>수신기 인증키 {weflab?.settings.receiver_token_configured ? '재발급' : '생성'}</button>
          </div>

          {receiverToken && <div className="weflab-token-box"><strong>새 수신기 인증키</strong><code>{receiverToken}</code><button type="button" onClick={() => void navigator.clipboard?.writeText(receiverToken)}>복사</button><small>이 키는 다시 표시되지 않습니다. Windows 수신기에 저장해 주세요.</small></div>}

          <label className="weflab-auto-toggle"><input type="checkbox" checked={Boolean(weflab?.settings.auto_register)} onChange={e => void weflabAction({ action: 'set_auto_register', enabled: e.target.checked })}/><span>자동 업보 등록</span></label>

          <div className="weflab-control-buttons">
            <button type="button" className="admin-secondary" disabled={weflabBusy} onClick={() => void weflabAction({ action: 'request_connection_test' }, '수신기에 연결 확인 요청을 보냈습니다.')}>연결 테스트</button>
            <button type="button" className="admin-primary" disabled={weflabBusy} onClick={() => void weflabAction({ action: 'set_enabled', enabled: !weflab?.settings.desired_enabled }, weflab?.settings.desired_enabled ? '연동 중지 요청을 저장했습니다.' : '연동 시작 요청을 저장했습니다.')}>{weflab?.settings.desired_enabled ? '연동 중지' : '연동 시작'}</button>
            <button type="button" className="admin-secondary" onClick={() => void loadWeflab()}>룰렛 목록 불러오기</button>
            <button type="button" className="admin-secondary" disabled={weflabBusy} onClick={() => void weflabAction({ action: 'request_preset_refresh' }, '수신기에 룰렛 항목 새로고침을 요청했습니다.')}>룰렛 항목 새로고침</button>
          </div>

          {weflab?.settings.last_test_requested_at && <p className="weflab-test-result">연결 테스트: {weflab.settings.last_test_ack_at ? '수신기 응답 확인 · ' + formatDate(weflab.settings.last_test_ack_at, true) : '수신기 응답 대기 중'}</p>}
          {weflab?.settings.receiver_error && <Notice error>{weflab.settings.receiver_error}</Notice>}
        </div>
      </AdminPanel>

      <AdminPanel title="룰렛 항목 → 업보 연결" description="실제로 수신된 프리셋 목록을 기준으로 매핑합니다. 이름이 같아도 저장 전에는 자동 등록되지 않습니다.">
        {weflab?.presets.length ? <div className="weflab-preset-list">
          {weflab.presets.map(preset => <details className="weflab-preset" key={preset.id} open><summary><strong>{preset.roulette_name}</strong><span>{preset.items.length}개 항목</span><small>최근 확인 {formatDate(preset.observed_at, true)}</small></summary><div className="weflab-mapping-head"><span>위플랩 당첨 항목</span><span>연결할 업보</span><span>별칭</span><span>누적</span><span>자동</span><span>관리</span></div>{preset.items.map(sourceItem => <MappingRow key={sourceItem} rouletteName={preset.roulette_name} sourceItem={sourceItem} items={items} mapping={mappingByKey.get(preset.roulette_name + '|||' + sourceItem)} onSaved={async () => { await loadWeflab(); await load() }} />)}</details>)}
        </div> : <p className="admin-empty">아직 수신기에 의해 확인된 룰렛 프리셋이 없습니다. 실제 수신기 연결 후 목록을 불러와 주세요.</p>}
      </AdminPanel>

      <AdminPanel title="최근 룰렛 수신 기록" description="테스트 데이터는 업보에 반영하지 않고 별도로 표시합니다.">
        <details className="weflab-event-log" open><summary>최근 {weflab?.events.length || 0}건 보기</summary><div className="weflab-event-table">
          {(weflab?.events || []).map(event => <div className="weflab-event-row" key={event.id}><time>{formatDate(event.received_at, true)}</time><span>{event.donor_display_name || event.donor_soop_id || '확인 필요'}</span><span>{event.roulette_name}</span><strong>{event.item_name}</strong><span>+{event.applied_quantity}</span><em className={'status-' + event.status}>{eventStatusLabel(event.status)}</em>{event.reason && <small>{event.reason}</small>}</div>)}
          {!weflab?.events.length && <p className="admin-empty">수신 기록이 없습니다.</p>}
        </div></details>
      </AdminPanel>
    </>}

    {tab === 'history' && <>
      <AdminPanel title="완료 내역" description="배송완료된 업보는 삭제하지 않고 기록으로 보존합니다.">
        <div className="upbo-history-list">{completions.length ? completions.map(row => <div className="upbo-history-row" key={row.id}><time>{formatDate(row.completed_at, true)}</time><strong>{row.person_name}</strong><span>{row.item_name}</span><b>× {row.quantity}</b><em>{row.status === 'reversed' ? '복구됨' : '완료'}</em>{row.status !== 'reversed' && <button type="button" className="admin-secondary compact" onClick={() => void undoCompletion(row)}>복구</button>}</div>) : <p className="admin-empty">완료 내역이 없습니다.</p>}</div>
      </AdminPanel>

      <AdminPanel title="최근 변경 기록" description="자동 룰렛 반영, 수동 조정, 배송완료 및 복구 기록입니다.">
        <div className="upbo-audit-list">{audit.slice(0, 200).map(row => <div className="upbo-audit-row" key={row.id}><time>{formatDate(row.created_at, true)}</time><span>{personMap.get(String(row.person_id || ''))?.soop_name || '-'}</span><span>{itemMap.get(String(row.item_id || ''))?.name || '-'}</span><strong>{row.quantity > 0 ? '+' + row.quantity : row.quantity}</strong><em>{row.source === 'roulette' ? '자동' : '관리자'}</em><small>{row.action}</small></div>)}{!audit.length && <p className="admin-empty">변경 기록이 없습니다.</p>}</div>
      </AdminPanel>
    </>}
  </>
}
