import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { AdminPanel, FormField, Notice } from '../../components/AdminCommon'
import { AppIcon } from '../../components/AppIcon'
import { Modal } from '../../components/Ui'
import { deleteRow, fetchAdminTable, fetchSchedules, saveRow, uploadImage } from '../../lib/data'
import { formatDate, formatTime, getMonthGrid, monthLabel, toDateKey } from '../../lib/dates'
import type { ScheduleCategory, ScheduleItem } from '../../types'

const emptySchedule = (date = toDateKey(new Date())) => ({
  title: '',
  schedule_date: date,
  start_time: '19:00',
  end_time: '',
  broadcast_status: 'on',
  category_id: '',
  description: '',
  participants: '',
  related_url: '',
  image_url: '',
  note: '',
  is_visible: true,
})

type TimeParts = { period: 'AM' | 'PM'; hour: string; minute: string }
const parseTime = (time?: string | null): TimeParts => {
  if (!time) return { period: 'AM', hour: '', minute: '' }
  const [h, m] = time.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return { period: 'AM', hour: '', minute: '' }
  return { period: h >= 12 ? 'PM' : 'AM', hour: String(h % 12 || 12), minute: String(m).padStart(2, '0') }
}
function encodeTime(value: TimeParts, label: string): string | null {
  if (!value.hour && !value.minute) return null
  const h = Number(value.hour), m = Number(value.minute || '0')
  if (!value.hour || !Number.isInteger(h) || h < 1 || h > 12 || !Number.isInteger(m) || m < 0 || m > 59) {
    throw new Error(label + '은 1~12시, 0~59분으로 입력해 주세요.')
  }
  return String(h % 12 + (value.period === 'PM' ? 12 : 0)).padStart(2, '0') + ':' + String(m).padStart(2, '0')
}

function TimeInput({ label, value, onChange, disabled }: { label: string; value: TimeParts; onChange: (value: TimeParts) => void; disabled: boolean }) {
  const numeric = (text: string) => text.replace(/[^0-9]/g, '').slice(0, 2)
  return <div className="form-field">
    <span>{label}</span>
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(64px, 1fr) minmax(0, 1fr) auto minmax(0, 1fr)', gap: 6, alignItems: 'center' }}>
      <select aria-label={label + ' 오전/오후'} disabled={disabled} value={value.period} onChange={e => onChange({ ...value, period: e.target.value as TimeParts['period'] })} style={{ minWidth: 0, width: '100%' }}>
        <option value="AM">오전</option><option value="PM">오후</option>
      </select>
      <input type="text" inputMode="numeric" pattern="[0-9]{1,2}" maxLength={2} aria-label={label + ' 시'} placeholder="시" disabled={disabled} value={value.hour} onChange={e => onChange({ ...value, hour: numeric(e.target.value) })} style={{ minWidth: 0, width: '100%', textAlign: 'center' }}/>
      <span aria-hidden="true">:</span>
      <input type="text" inputMode="numeric" pattern="[0-9]{1,2}" maxLength={2} aria-label={label + ' 분'} placeholder="분" disabled={disabled} value={value.minute} onChange={e => onChange({ ...value, minute: numeric(e.target.value) })} style={{ minWidth: 0, width: '100%', textAlign: 'center' }}/>
    </div>
  </div>
}

export default function AdminSchedulePage() {
  const [items, setItems] = useState<ScheduleItem[]>([])
  const [categories, setCategories] = useState<ScheduleCategory[]>([])
  const [form, setForm] = useState<Record<string, any>>(() => emptySchedule())
  const [startTime, setStartTime] = useState<TimeParts>(() => parseTime('19:00'))
  const [endTime, setEndTime] = useState<TimeParts>(() => parseTime())
  const [selectingDates, setSelectingDates] = useState(false)
  const [selectedDates, setSelectedDates] = useState<string[]>([])
  const [bulkDates, setBulkDates] = useState<string[]>([])
  const [editingId, setEditingId] = useState<string | undefined>()
  const [editorOpen, setEditorOpen] = useState(false)
  const [month, setMonth] = useState(() => new Date())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const days = useMemo(() => getMonthGrid(month), [month])
  const range = useMemo(() => [toDateKey(days[0]), toDateKey(days[days.length - 1])] as const, [days])

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const [schedules, cats] = await Promise.all([
        fetchSchedules(range[0], range[1], true),
        fetchAdminTable<ScheduleCategory>('schedule_categories', 'sort_order'),
      ])
      setItems(schedules)
      setCategories(cats)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : '일정을 불러오지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }, [range])

  useEffect(() => { void load() }, [load])

  const byDate = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>()
    for (const item of items) {
      map.set(item.schedule_date, [...(map.get(item.schedule_date) || []), item])
    }
    return map
  }, [items])

  const restCategory = useMemo(
    () => categories.find(category => {
      const name = String(category.name || '').trim()
      return name === '휴방' || name === '휴뱅' || name.includes('휴방')
    }) || null,
    [categories],
  )

  async function ensureRestCategoryId() {
    if (restCategory?.id) return restCategory.id
    const row = await saveRow('schedule_categories', {
      name: '휴방',
      color: '#BFC3D2',
      sort_order: categories.length + 1,
      is_visible: true,
    })
    const created = row as ScheduleCategory
    setCategories(current => [...current, created].sort((a, b) => a.sort_order - b.sort_order))
    return created.id
  }

  async function setRestDay(enabled: boolean) {
    setError(null)
    if (enabled) {
      try {
        const categoryId = await ensureRestCategoryId()
        setForm(value => ({
          ...value,
          broadcast_status: 'off',
          title: '휴방',
          category_id: categoryId,
          start_time: '',
          end_time: '',
        }))
        setStartTime(parseTime())
        setEndTime(parseTime())
      } catch (e) {
        setError(e instanceof Error ? e.message : '휴방 카테고리를 설정하지 못했습니다.')
      }
      return
    }

    setForm(value => ({
      ...value,
      broadcast_status: 'on',
      title: value.title === '휴방' ? '' : value.title,
      category_id: restCategory?.id && value.category_id === restCategory.id ? '' : value.category_id,
    }))
    if (!startTime.hour) setStartTime(parseTime('19:00'))
  }

  function toggleDate(date: string) {
    setSelectedDates(current => current.includes(date) ? current.filter(day => day !== date) : [...current, date].sort())
  }

  function openNew(date = toDateKey(new Date()), dates: string[] = []) {
    setEditingId(undefined)
    setForm(emptySchedule(date))
    setStartTime(parseTime('19:00'))
    setEndTime(parseTime())
    setBulkDates(dates)
    setError(null)
    setMessage(null)
    setEditorOpen(true)
  }

  function openEdit(item: ScheduleItem) {
    setEditingId(item.id)
    setBulkDates([])
    const status = item.broadcast_status === 'off' ? 'off' : 'on'
    setStartTime(parseTime(status === 'off' ? null : (item.start_time || '19:00')))
    setEndTime(parseTime(status === 'off' ? null : item.end_time))
    setMessage(null)
    setForm({
      ...item,
      broadcast_status: status,
      start_time: status === 'off' ? '' : (item.start_time?.slice(0, 5) || '19:00'),
      end_time: status === 'off' ? '' : (item.end_time?.slice(0, 5) || ''),
    })
    setError(null)
    setEditorOpen(true)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    setError(null)
    const dates = !editingId && bulkDates.length ? bulkDates : [String(form.schedule_date || '')]
    const completed: string[] = []
    try {
      const broadcastStatus = form.broadcast_status === 'off' ? 'off' : 'on'
      const restCategoryId = broadcastStatus === 'off' ? await ensureRestCategoryId() : null
      const payload = {
        ...form,
        title: broadcastStatus === 'off' ? '휴방' : form.title,
        broadcast_status: broadcastStatus,
        start_time: broadcastStatus === 'off' ? null : (encodeTime(startTime, '시작 시간') || '19:00'),
        end_time: broadcastStatus === 'off' ? null : encodeTime(endTime, '종료 시간'),
        category_id: broadcastStatus === 'off' ? restCategoryId : (form.category_id || null),
        image_url: form.image_url || null,
        related_url: form.related_url || null,
      }
      if (dates.some(date => !date)) throw new Error('날짜를 선택해 주세요.')
      // Save sequentially: the existing API writes the shared JSON store.
      for (const date of dates) {
        await saveRow('schedules', { ...payload, schedule_date: date }, editingId)
        completed.push(date)
      }
      setMessage(editingId ? '일정을 수정했습니다.' : dates.length > 1 ? dates.length + '일의 일정을 추가했습니다.' : '일정을 추가했습니다.')
      setEditorOpen(false)
      setEditingId(undefined)
      setBulkDates([])
      setSelectedDates([])
      setSelectingDates(false)
      setForm(emptySchedule(form.schedule_date || toDateKey(new Date())))
      await load()
    } catch (e) {
      const detail = e instanceof Error ? e.message : '저장 실패'
      if (completed.length && !editingId) {
        const remaining = dates.filter(date => !completed.includes(date))
        setBulkDates(remaining)
        setSelectedDates(remaining)
        await load()
        setError(completed.length + '일은 저장되었고, 나머지 ' + remaining.length + '일은 저장되지 않았습니다. 다시 저장하면 남은 날짜만 등록합니다. (' + detail + ')')
      } else {
        setError(detail)
      }
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    if (!window.confirm('이 일정을 삭제하시겠습니까?')) return
    setBusy(true)
    setMessage(null)
    setError(null)
    try {
      await deleteRow('schedules', id)
      setMessage('일정을 삭제했습니다.')
      setEditorOpen(false)
      setEditingId(undefined)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '삭제 실패')
    } finally {
      setBusy(false)
    }
  }

  async function image(file?: File) {
    if (!file) return
    setBusy(true)
    try {
      const url = await uploadImage(file, 'schedule')
      setForm(value => ({ ...value, image_url: url }))
      setMessage('이미지가 업로드되었습니다. 저장 버튼을 눌러 적용해 주세요.')
    } catch (e) {
      setError(e instanceof Error ? e.message : '업로드 실패')
    } finally {
      setBusy(false)
    }
  }

  const weekday = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

  return <>
    <div className="admin-page-title admin-schedule-page-title">
      <div>
        <span>SCHEDULE CMS</span>
        <h1>일정 관리</h1>
        <p>사이트와 같은 달력에서 날짜나 일정을 바로 선택해 수정합니다.</p>
      </div>
      <button className="admin-primary" type="button" onClick={() => openNew()}>+ 새 일정</button>
    </div>

    {message && <Notice>{message}</Notice>}
    {error && <Notice error>{error}</Notice>}

    <AdminPanel
      title="일정 달력"
      description="빈 날짜를 더블클릭하거나 + 버튼을 누르면 새 일정을 추가할 수 있습니다. 등록된 일정은 클릭하면 바로 수정됩니다."
    >
      <div className="admin-schedule-calendar">
        <div className="schedule-calendar-head">
          <button type="button" onClick={() => setMonth(value => new Date(value.getFullYear(), value.getMonth() - 1, 1))} aria-label="이전 달"><AppIcon name="chevron-left" /></button>
          <h2>{monthLabel(month)}</h2>
          <button type="button" onClick={() => setMonth(value => new Date(value.getFullYear(), value.getMonth() + 1, 1))} aria-label="다음 달"><AppIcon name="chevron-right" /></button>
        </div>
        <div className="admin-schedule-today-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <button className="admin-secondary compact" type="button" onClick={() => setMonth(new Date())}>오늘로 이동</button>
          <button className={selectingDates ? 'admin-primary compact' : 'admin-secondary compact'} type="button" disabled={busy} aria-pressed={selectingDates} onClick={() => { setSelectingDates(!selectingDates); setSelectedDates([]) }}>{selectingDates ? '다중 선택 취소' : '여러 날짜 선택'}</button>
          {selectingDates && <>
            <span aria-live="polite">{selectedDates.length}일 선택</span>
            <button className="admin-secondary compact" type="button" disabled={!selectedDates.length || busy} onClick={() => setSelectedDates([])}>선택 초기화</button>
            <button className="admin-primary compact" type="button" disabled={!selectedDates.length || busy} onClick={() => openNew(selectedDates[0], selectedDates)}>선택한 {selectedDates.length}일 일정 추가</button>
          </>}
        </div>
        {selectingDates && <p style={{ margin: '8px 0', fontSize: 13 }}>달력에서 등록할 날짜를 클릭하세요. 다시 클릭하면 선택이 해제되며, 다른 달로 이동해도 선택은 유지됩니다.</p>}
        <div className="schedule-legend">
          {categories.filter(category => category.is_visible !== false).map(category => <span key={category.id}><i style={{ background: category.color }} />{category.name}</span>)}
        </div>

        <div className="schedule-weekdays">{weekday.map(day => <span key={day}>{day}</span>)}</div>

        <div className="schedule-month-grid">
          {days.map(date => {
            const key = toDateKey(date)
            const dateItems = byDate.get(key) || []
            const sameMonth = date.getMonth() === month.getMonth()
            const isToday = key === toDateKey(new Date())
            const selected = selectingDates && selectedDates.includes(key)
            return <div
              className={'schedule-day admin-schedule-day ' + (sameMonth ? '' : 'outside ') + (isToday ? 'today' : '')}
              key={key}
              onClick={selectingDates ? () => toggleDate(key) : undefined}
              onDoubleClick={() => { if (!selectingDates) openNew(key) }}
              style={selectingDates ? { cursor: 'pointer', ...(selected ? { background: '#E7E2FA', boxShadow: 'inset 0 0 0 2px #8C79C8' } : {}) } : undefined}
            >
              {selectingDates ? <button type="button" className="schedule-day-number" aria-label={formatDate(key) + ' 선택'} aria-pressed={selected} onClick={e => { e.stopPropagation(); toggleDate(key) }} style={{ border: 0, background: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer', padding: 0 }}>{date.getDate()}{selected ? ' ✓' : ''}</button> : <span className="schedule-day-number">{date.getDate()}</span>}
              {!selectingDates && <button
                className="admin-calendar-add"
                type="button"
                aria-label={formatDate(key) + ' 일정 추가'}
                title="일정 추가"
                onClick={e => { e.stopPropagation(); openNew(key) }}
              >+</button>}
              <div className="schedule-day-events">
                {dateItems.map(item => <button
                  type="button"
                  className={'schedule-cell-event admin-schedule-event ' + (item.is_visible ? '' : 'is-hidden')}
                  key={item.id}
                  style={{ '--event': item.category?.color || '#A79BD9' } as CSSProperties}
                  onClick={e => { e.stopPropagation(); if (selectingDates) toggleDate(key); else openEdit(item) }}
                  onDoubleClick={e => e.stopPropagation()}
                  title={item.title + ' · 클릭해서 수정'}
                >
                  <small>{item.broadcast_status === 'off' ? '휴뱅' : `뱅온 ${formatTime(item.start_time || '19:00') || '오후 7:00'}`}</small>
                  <strong className="schedule-event-title">{item.title}</strong>
                  {!item.is_visible && <em>비공개</em>}
                </button>)}
              </div>
            </div>
          })}
        </div>
      </div>
    </AdminPanel>

    <Modal
      open={editorOpen}
      onClose={() => { if (!busy) setEditorOpen(false) }}
      title={editingId ? '일정 수정' : '일정 추가'}
    >
      {error && <Notice error>{error}</Notice>}
      <form className="admin-form admin-schedule-editor" onSubmit={submit}>
        <FormField label="일정 이름"><input required autoFocus disabled={busy || form.broadcast_status === 'off'} value={form.title || ''} onChange={e => setForm(value => ({ ...value, title: e.target.value }))}/></FormField>
        {!editingId && bulkDates.length > 0 ? <div className="form-field">
          <span>선택한 날짜 ({bulkDates.length}일)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: 112, overflowY: 'auto' }}>
            {bulkDates.map(date => <span key={date} style={{ border: '1px solid #D9D1F0', borderRadius: 8, padding: '4px 8px', fontSize: 12 }}>{formatDate(date)}</span>)}
          </div>
          <small>선택한 날짜마다 같은 일정이 등록됩니다.</small>
        </div> : <FormField label="날짜"><input required type="date" value={form.schedule_date || ''} onChange={e => setForm(value => ({ ...value, schedule_date: e.target.value }))}/></FormField>}
        <div className="form-field admin-rest-day-field">
          <span>휴방 설정</span>
          <label className={form.broadcast_status === 'off' ? 'admin-rest-day-check active' : 'admin-rest-day-check'}>
            <input
              type="checkbox"
              checked={form.broadcast_status === 'off'}
              disabled={busy}
              onChange={e => { void setRestDay(e.target.checked) }}
            />
            <span>
              <strong>휴뱅</strong>
              <small>체크하면 제목과 카테고리가 자동으로 ‘휴방’으로 설정되고 시간은 숨겨집니다.</small>
            </span>
          </label>
        </div>
        <TimeInput label="시작 시간" value={startTime} onChange={setStartTime} disabled={busy || form.broadcast_status === 'off'}/>
        <TimeInput label="종료 시간" value={endTime} onChange={setEndTime} disabled={busy || form.broadcast_status === 'off'}/>
        <FormField label="카테고리">
          <select disabled={busy || form.broadcast_status === 'off'} value={form.category_id || ''} onChange={e => setForm(value => ({ ...value, category_id: e.target.value }))}>
            <option value="">기타 / 미지정</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </FormField>
        <FormField label="참여자"><input value={form.participants || ''} onChange={e => setForm(value => ({ ...value, participants: e.target.value }))}/></FormField>
        <FormField label="상세 설명"><textarea value={form.description || ''} onChange={e => setForm(value => ({ ...value, description: e.target.value }))}/></FormField>
        <FormField label="비고"><textarea value={form.note || ''} onChange={e => setForm(value => ({ ...value, note: e.target.value }))}/></FormField>
        <FormField label="관련 URL"><input type="url" value={form.related_url || ''} onChange={e => setForm(value => ({ ...value, related_url: e.target.value }))}/></FormField>
        <FormField label="이미지">
          <input type="file" accept="image/*" onChange={e => void image(e.target.files?.[0])}/>
          {form.image_url && <img className="admin-preview" src={form.image_url} alt="일정 미리보기"/>}
        </FormField>
        <FormField label="사이트 공개"><input type="checkbox" checked={Boolean(form.is_visible)} onChange={e => setForm(value => ({ ...value, is_visible: e.target.checked }))}/></FormField>

        <div className="form-actions span-all admin-schedule-editor-actions">
          {editingId && <button className="admin-secondary danger" type="button" disabled={busy} onClick={() => void remove(editingId)}>삭제</button>}
          <span />
          <button className="admin-secondary" type="button" disabled={busy} onClick={() => setEditorOpen(false)}>취소</button>
          <button className="admin-primary" disabled={busy}>{busy ? '저장 중...' : !editingId && bulkDates.length > 1 ? bulkDates.length + '일 일괄 저장' : '저장'}</button>
        </div>
      </form>
    </Modal>
  </>
}
