import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AppIcon } from '../../components/AppIcon'
import { Notice } from '../../components/AdminCommon'
import { deleteAdminMemoryNote, fetchAdminMemoryNotes, saveAdminMemoryNote } from '../../lib/data'
import { toDateKey } from '../../lib/dates'
import type { MemoryNote, MemoryTimelineEntry } from '../../types'

const KIND_LABELS: Record<MemoryNote['kind'], string> = {
  viewer: '시청자',
  streamer: '스트리머',
  content: '참여 콘텐츠',
  other: '기타 기억',
}

const FILTERS: Array<{ value: 'all' | MemoryNote['kind']; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'viewer', label: '시청자' },
  { value: 'streamer', label: '스트리머' },
  { value: 'content', label: '콘텐츠' },
  { value: 'other', label: '기타' },
]

function emptyNote(): MemoryNote {
  return {
    id: '',
    title: '',
    kind: 'viewer',
    first_met_date: '',
    first_met_context: '',
    related_people: '',
    related_content: '',
    tags: [],
    body: '',
    important: false,
    timeline: [],
  }
}

function updatedLabel(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(date)
}

function searchable(note: MemoryNote) {
  return [
    note.title,
    KIND_LABELS[note.kind],
    note.first_met_date,
    note.first_met_context,
    note.related_people,
    note.related_content,
    note.body,
    ...(note.tags || []),
    ...(note.timeline || []).flatMap(entry => [entry.date, entry.text]),
  ].join(' ').toLocaleLowerCase()
}

function compactText(value: string, fallback = '') {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  return text || fallback
}

export default function AdminMemoryPage() {
  const [notes, setNotes] = useState<MemoryNote[]>([])
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | MemoryNote['kind']>('all')
  const [importantOnly, setImportantOnly] = useState(false)
  const [selected, setSelected] = useState<MemoryNote | null>(null)
  const [editing, setEditing] = useState<MemoryNote | null>(null)
  const [tagText, setTagText] = useState('')
  const [timelineDate, setTimelineDate] = useState(() => toDateKey(new Date()))
  const [timelineText, setTimelineText] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    try {
      setNotes(await fetchAdminMemoryNotes())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : '기억 메모를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  useEffect(() => {
    if (!selected && !editing) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy) return
      if (editing) setEditing(null)
      else setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = before
      window.removeEventListener('keydown', onKey)
    }
  }, [selected, editing, busy])

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return [...notes]
      .filter(note => kind === 'all' || note.kind === kind)
      .filter(note => !importantOnly || note.important)
      .filter(note => !q || searchable(note).includes(q))
      .sort((a, b) => {
        const star = Number(Boolean(b.important)) - Number(Boolean(a.important))
        if (star) return star
        return String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
      })
  }, [notes, query, kind, importantOnly])

  function openNew() {
    const note = emptyNote()
    setSelected(null)
    setEditing(note)
    setTagText('')
    setTimelineDate(toDateKey(new Date()))
    setTimelineText('')
    setMessage(null)
    setError(null)
  }

  function openDetail(note: MemoryNote) {
    setEditing(null)
    setSelected(note)
    setMessage(null)
    setError(null)
  }

  function openEdit(note: MemoryNote) {
    setEditing(structuredClone(note))
    setTagText((note.tags || []).join(', '))
    setTimelineDate(toDateKey(new Date()))
    setTimelineText('')
    setMessage(null)
    setError(null)
  }

  function patch(values: Partial<MemoryNote>) {
    setEditing(current => current ? { ...current, ...values } : current)
  }

  function syncTags(value: string) {
    setTagText(value)
    const tags = value
      .split(',')
      .map(tag => tag.trim())
      .filter(Boolean)
      .filter((tag, index, array) => array.indexOf(tag) === index)
      .slice(0, 30)
    patch({ tags })
  }

  function addTimeline() {
    const text = timelineText.trim()
    if (!editing || !text) return
    const entry: MemoryTimelineEntry = {
      id: crypto.randomUUID(),
      date: timelineDate || toDateKey(new Date()),
      text,
      created_at: new Date().toISOString(),
    }
    patch({
      timeline: [entry, ...(editing.timeline || [])].sort((a, b) =>
        String(b.date || '').localeCompare(String(a.date || '')) ||
        String(b.created_at || '').localeCompare(String(a.created_at || ''))
      ),
    })
    setTimelineText('')
  }

  function removeTimeline(id: string) {
    if (!editing) return
    patch({ timeline: (editing.timeline || []).filter(entry => entry.id !== id) })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    setBusy(true)
    setMessage(null)
    setError(null)
    try {
      const saved = await saveAdminMemoryNote(editing)
      setNotes(current => {
        const exists = current.some(note => note.id === saved.id)
        return exists ? current.map(note => note.id === saved.id ? saved : note) : [saved, ...current]
      })
      setEditing(null)
      setSelected(saved)
      setMessage('기억 메모를 저장했습니다.')
    } catch (e) {
      setError(e instanceof Error ? e.message : '기억 메모 저장에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!editing?.id) {
      setEditing(null)
      return
    }
    if (!window.confirm('이 기억 메모를 삭제할까요? 삭제한 내용은 복구할 수 없습니다.')) return
    setBusy(true)
    setMessage(null)
    setError(null)
    try {
      await deleteAdminMemoryNote(editing.id)
      setNotes(current => current.filter(note => note.id !== editing.id))
      setEditing(null)
      setSelected(null)
      setMessage('기억 메모를 삭제했습니다.')
    } catch (e) {
      setError(e instanceof Error ? e.message : '기억 메모 삭제에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="admin-memory-page">
    <div className="admin-memory-title-row">
      <div className="admin-page-title admin-memory-title-copy">
        <span>PRIVATE MEMORY</span>
        <h1>기억 메모</h1>
        <p>방송하면서 알게 된 사람, 함께한 콘텐츠, 기억해 두고 싶은 관계와 이야기를 개인적으로 기록합니다.</p>
        <div className="admin-memory-private-badge">🔒 관리자 전용 · 공개 사이트에 포함되지 않음</div>
      </div>
      <button className="admin-primary" type="button" onClick={openNew}>+ 새 메모</button>
    </div>

    {message && <Notice>{message}</Notice>}
    {error && !editing && <Notice error>{error}</Notice>}

    <div className="admin-memory-toolbar">
      <label className="admin-memory-search">
        <AppIcon name="search" />
        <input
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="이름, 콘텐츠, 태그, 메모 내용 검색"
          aria-label="기억 메모 검색"
        />
      </label>

      <div className="admin-memory-filter-row">
        {FILTERS.map(filter => <button
          key={filter.value}
          type="button"
          className={kind === filter.value ? 'active' : ''}
          onClick={() => setKind(filter.value)}
        >{filter.label}</button>)}
      </div>

      <button
        className={'admin-memory-important-toggle ' + (importantOnly ? 'active' : '')}
        type="button"
        aria-pressed={importantOnly}
        onClick={() => setImportantOnly(value => !value)}
      >★ 중요만</button>
    </div>

    <section className="admin-memory-grid" aria-busy={loading}>
      {loading
        ? <div className="admin-memory-empty">기억 메모를 불러오는 중...</div>
        : filtered.length
          ? filtered.map(note => <button className="admin-memory-card" type="button" key={note.id} onClick={() => openDetail(note)}>
            <div className="admin-memory-card-head">
              <span className="admin-memory-kind">{KIND_LABELS[note.kind]}</span>
              {note.important && <span className="admin-memory-star" aria-label="중요">★</span>}
            </div>
            <strong>{note.title}</strong>
            <p className="admin-memory-card-preview">{compactText(note.body, note.timeline?.[0]?.text || '기억 메모 내용이 아직 없습니다.')}</p>
            <div className="admin-memory-card-meta">
              {(note.first_met_context || note.first_met_date) && <span>
                처음 · {[note.first_met_context, note.first_met_date].filter(Boolean).join(' · ')}
              </span>}
              {note.timeline?.[0] && <span>최근 기록 · {note.timeline[0].date}</span>}
            </div>
            {note.tags?.length > 0 && <div className="admin-memory-tags">{note.tags.slice(0, 3).map(tag => <span key={tag}>#{tag}</span>)}</div>}
          </button>)
          : <div className="admin-memory-empty">조건에 맞는 기억 메모가 없습니다.</div>}
    </section>

    {selected && !editing && <>
      <button className="admin-memory-backdrop" type="button" aria-label="상세보기 닫기" onClick={() => setSelected(null)} />
      <aside className="admin-memory-viewer" role="dialog" aria-modal="true" aria-label={selected.title + ' 기억 메모 상세'}>
        <header className="admin-memory-viewer-head">
          <div>
            <div className="admin-memory-viewer-kicker">
              <span className="admin-memory-kind">{KIND_LABELS[selected.kind]}</span>
              {selected.important && <span className="admin-memory-star">★</span>}
            </div>
            <h2>{selected.title}</h2>
            {selected.updated_at && <small>마지막 수정 {updatedLabel(selected.updated_at)}</small>}
          </div>
          <button className="admin-memory-editor-close" type="button" aria-label="닫기" onClick={() => setSelected(null)}>×</button>
        </header>

        <div className="admin-memory-viewer-body">
          {(selected.first_met_date || selected.first_met_context || selected.related_people || selected.related_content) && <section className="admin-memory-viewer-summary">
            {selected.first_met_date && <div><small>처음 알게 된 날짜</small><strong>{selected.first_met_date}</strong></div>}
            {selected.first_met_context && <div><small>처음 알게 된 곳 / 콘텐츠</small><strong>{selected.first_met_context}</strong></div>}
            {selected.related_people && <div><small>관련 인물</small><strong>{selected.related_people}</strong></div>}
            {selected.related_content && <div><small>관련 콘텐츠</small><strong>{selected.related_content}</strong></div>}
          </section>}

          {selected.tags?.length > 0 && <div className="admin-memory-viewer-tags">
            {selected.tags.map(tag => <span key={tag}>#{tag}</span>)}
          </div>}

          <section className="admin-memory-viewer-section">
            <h3>기억 메모</h3>
            <div className={'admin-memory-viewer-note ' + (!selected.body.trim() ? 'is-empty' : '')}>
              {selected.body.trim() || '작성된 기억 메모가 없습니다.'}
            </div>
          </section>

          <section className="admin-memory-viewer-section">
            <div className="admin-memory-viewer-section-head">
              <h3>기록 타임라인</h3>
              <small>{selected.timeline?.length || 0}개의 기록</small>
            </div>
            <div className="admin-memory-viewer-timeline">
              {selected.timeline?.length
                ? selected.timeline.map(entry => <article key={entry.id}>
                  <time>{entry.date || '날짜 없음'}</time>
                  <p>{entry.text}</p>
                </article>)
                : <div className="admin-memory-viewer-empty">아직 추가 기록이 없습니다.</div>}
            </div>
          </section>
        </div>

        <footer className="admin-memory-viewer-footer">
          <button className="admin-secondary" type="button" onClick={() => setSelected(null)}>닫기</button>
          <button className="admin-primary" type="button" onClick={() => openEdit(selected)}>수정</button>
        </footer>
      </aside>
    </>}

    {editing && <>
      <button className="admin-memory-backdrop" type="button" aria-label="편집창 닫기" onClick={() => { if (!busy) setEditing(null) }} />
      <form className="admin-memory-editor" onSubmit={save}>
        <header className="admin-memory-editor-head">
          <div>
            <small>PRIVATE MEMORY · EDIT</small>
            <h2>{editing.id ? editing.title || '기억 메모 수정' : '새 기억 메모'}</h2>
          </div>
          <button className="admin-memory-editor-close" type="button" aria-label="닫기" disabled={busy} onClick={() => setEditing(null)}>×</button>
        </header>

        <div className="admin-memory-editor-body">
          {error && <Notice error>{error}</Notice>}
          <div className="admin-memory-form-grid">
            <label className="form-field">
              <span>이름 / 제목</span>
              <input required autoFocus value={editing.title} onChange={event => patch({ title: event.target.value })} placeholder="시청자, 스트리머 또는 콘텐츠 이름" />
            </label>

            <label className="form-field">
              <span>분류</span>
              <select value={editing.kind} onChange={event => patch({ kind: event.target.value as MemoryNote['kind'] })}>
                <option value="viewer">시청자</option>
                <option value="streamer">스트리머</option>
                <option value="content">참여 콘텐츠</option>
                <option value="other">기타 기억</option>
              </select>
            </label>

            <label className="form-field">
              <span>처음 알게 된 날짜</span>
              <input type="date" value={editing.first_met_date} onChange={event => patch({ first_met_date: event.target.value })} />
            </label>

            <label className="form-field">
              <span>처음 알게 된 곳 / 콘텐츠</span>
              <input value={editing.first_met_context} onChange={event => patch({ first_met_context: event.target.value })} placeholder="예: 꾸다방3 서버, 합방, 방송 채팅" />
            </label>

            <label className="form-field">
              <span>관련 인물</span>
              <input value={editing.related_people} onChange={event => patch({ related_people: event.target.value })} placeholder="함께 알게 된 스트리머·시청자 등" />
            </label>

            <label className="form-field">
              <span>관련 콘텐츠</span>
              <input value={editing.related_content} onChange={event => patch({ related_content: event.target.value })} placeholder="함께 참여했던 서버·합방·게임 등" />
            </label>

            <label className="form-field span-all">
              <span>태그</span>
              <input value={tagText} onChange={event => syncTags(event.target.value)} placeholder="마크, 합방, 시청자처럼 쉼표로 구분" />
            </label>

            <label className="admin-memory-important-check span-all">
              <input type="checkbox" checked={editing.important} onChange={event => patch({ important: event.target.checked })} />
              <span>★ 중요한 기억으로 표시</span>
            </label>

            <label className="form-field span-all admin-memory-main-note">
              <span>기억 메모</span>
              <textarea
                value={editing.body}
                onChange={event => patch({ body: event.target.value })}
                placeholder="이 사람을 어떻게 알게 되었는지, 기억해 두고 싶은 이야기, 방송에서 있었던 일 등을 자유롭게 기록해 주세요."
              />
            </label>
          </div>

          <section className="admin-memory-timeline">
            <div className="admin-memory-timeline-head">
              <h3>기록 타임라인</h3>
              <small>새로운 일이 생길 때 기존 메모를 지우지 않고 계속 추가할 수 있어요.</small>
            </div>

            <div className="admin-memory-timeline-compose">
              <input type="date" value={timelineDate} onChange={event => setTimelineDate(event.target.value)} aria-label="기록 날짜" />
              <textarea value={timelineText} onChange={event => setTimelineText(event.target.value)} placeholder="오늘 기억해 둘 내용을 적어 주세요." />
              <button className="admin-secondary compact" type="button" disabled={!timelineText.trim()} onClick={addTimeline}>기록 추가</button>
            </div>

            <div className="admin-memory-timeline-list">
              {(editing.timeline || []).length
                ? editing.timeline.map(entry => <div className="admin-memory-timeline-entry" key={entry.id}>
                  <time>{entry.date || '날짜 없음'}</time>
                  <p>{entry.text}</p>
                  <button type="button" onClick={() => removeTimeline(entry.id)}>삭제</button>
                </div>)
                : <div className="admin-memory-empty">아직 추가 기록이 없습니다.</div>}
            </div>
          </section>
        </div>

        <footer className="admin-memory-editor-footer">
          {editing.id && <button className="admin-secondary danger" type="button" disabled={busy} onClick={() => void remove()}>삭제</button>}
          <span className="spacer" />
          <button className="admin-secondary" type="button" disabled={busy} onClick={() => setEditing(null)}>취소</button>
          <button className="admin-primary" disabled={busy}>{busy ? '저장 중...' : '저장'}</button>
        </footer>
      </form>
    </>}
  </div>
}
