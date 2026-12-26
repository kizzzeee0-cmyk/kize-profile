import { useEffect, useMemo, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { EmptyState, LoadingBlocks, StatusMessage } from '../components/Ui'
import { fetchUpboItems, fetchUpboPeople, fetchUpboResults, fetchUpboUpdatedAt } from '../lib/data'
import { usePublicData } from '../lib/PublicDataContext'
import { makeTextGetter } from '../lib/text'
import type { UpboItem, UpboPerson, UpboResult } from '../types'
import { advanceSoopProfileImage, liveSoopProfileUrl, soopProfileRefreshKey } from '../lib/soop'
import { useLiveSoopPeople } from '../lib/useLiveSoopPeople'

function formatUpboUpdatedDate(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const pick = (type: string) => parts.find(part => part.type === type)?.value || ''
  return `${pick('year')}.${pick('month')}.${pick('day')}`
}

function getExpiryDate(result: UpboResult, item?: UpboItem) {
  const months = Math.max(0, Number(item?.expiry_months || 0))
  if (!months) return null
  const base = result.updated_at || result.created_at
  if (!base) return null
  const date = new Date(base)
  if (Number.isNaN(date.getTime())) return null
  date.setMonth(date.getMonth() + months)
  return date
}

function formatExpiryDate(date: Date | null) {
  if (!date) return null
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date)
  const pick = (type: string) => parts.find(part => part.type === type)?.value || ''
  return `${pick('month')}월 ${pick('day')}일까지`
}

function Avatar({ person, refreshKey }: { person: UpboPerson; refreshKey: string }) {
  return <div className="upbo-avatar reference">
    <img
      key={person.soop_id + ':' + refreshKey}
      data-profile-index="0"
      src={liveSoopProfileUrl(person.soop_id, refreshKey)}
      alt=""
      onError={e => {
        void advanceSoopProfileImage(
          e.currentTarget,
          person.soop_id,
          person.profile_image_url || '',
          refreshKey,
        )
      }}
    />
    <span className="upbo-avatar-fallback">{person.soop_name.slice(0, 1)}</span>
  </div>
}

export default function WorkPage() {
  const { data, loading: publicLoading, error: publicError } = usePublicData()
  const t = makeTextGetter(data.siteTexts)
  const [storedPeople, setPeople] = useState<UpboPerson[]>([])
  const [items, setItems] = useState<UpboItem[]>([])
  const [results, setResults] = useState<UpboResult[]>([])
  const activePeople = useMemo(() => {
    const activeIds = new Set(results.map(result => result.person_id))
    return storedPeople.filter(person => activeIds.has(person.id))
  }, [storedPeople, results])
  const people = useLiveSoopPeople(activePeople)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [profileRefreshKey, setProfileRefreshKey] = useState(() => soopProfileRefreshKey())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([fetchUpboPeople(), fetchUpboItems(), fetchUpboResults(), fetchUpboUpdatedAt()])
      .then(([p, i, r, updatedAt]) => {
        setPeople(p)
        setItems(i)
        setResults(r.filter(item => Number(item.quantity || 0) > 0))
        setLastUpdatedAt(updatedAt)
      })
      .catch(e => setError(e instanceof Error ? e.message : '업보 데이터를 불러오지 못했습니다.'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextNow = Date.now()
      setNow(nextNow)
      setProfileRefreshKey(current => {
        const next = soopProfileRefreshKey(nextNow)
        return current === next ? current : next
      })
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!selectedPersonId) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedPersonId(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [selectedPersonId])

  const itemMap = useMemo(() => new Map(items.map(item => [item.id, item])), [items])

  const resultMap = useMemo(() => {
    const map = new Map<string, UpboResult[]>()
    results.forEach(result => map.set(result.person_id, [...(map.get(result.person_id) || []), result]))
    return map
  }, [results])

  const activeResultsForPerson = (personId: string) => {
    return (resultMap.get(personId) || []).filter(result => {
      if (Number(result.quantity || 0) <= 0) return false
      const item = result.item_id ? itemMap.get(String(result.item_id)) : items.find(row => row.name === result.result_label)
      const expiry = getExpiryDate(result, item)
      return !expiry || expiry.getTime() >= now
    })
  }

  const viewerRows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return people
      .map(person => {
        const personResults = activeResultsForPerson(person.id)
        const total = personResults.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
        return { person, results: personResults, total }
      })
      .filter(row => row.total > 0)
      .filter(row => !q || row.person.soop_name.toLocaleLowerCase().includes(q) || row.person.soop_id.toLocaleLowerCase().includes(q))
      .sort((a, b) => b.total - a.total || a.person.sort_order - b.person.sort_order)
  }, [people, resultMap, itemMap, items, query, now])

  const selectedRow = selectedPersonId
    ? viewerRows.find(row => row.person.id === selectedPersonId) || null
    : null

  const updatedLabel = formatUpboUpdatedDate(lastUpdatedAt)

  return <div className="diary-page upbo-diary-page">
    <div className="diary-page-heading upbo-page-heading">
      <div><h1>{t('upbo_title', '업보 현황')}</h1><small>{t('upbo_label', 'UPBO')}</small></div>
      {updatedLabel && <div className="upbo-last-updated"><span>마지막 업데이트</span><strong>{updatedLabel}</strong></div>}
    </div>

    {error && <StatusMessage tone="error">{error}</StatusMessage>}

    <section className="upbo-pledges" aria-labelledby="upbo-pledges-title">
      <h2 id="upbo-pledges-title">누적 공약 및 벌칙</h2>
      {data.pledges.length > 0 ? <ul className="upbo-pledge-list">
        {data.pledges.map(pledge => <li key={pledge.id}>
          <strong>{pledge.title}</strong>
          {pledge.description && <span>{pledge.description}</span>}
        </li>)}
      </ul> : <p className="upbo-pledges-empty">{publicLoading ? '불러오는 중...' : publicError ? '목록을 불러오지 못했습니다.' : '등록된 공약 및 벌칙이 없습니다.'}</p>}
    </section>

    <section className="upbo-filter-bar compact public-search-only">
      <label className="diary-search">
        <AppIcon name="search" />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="시청자 이름 또는 SOOP 아이디 검색"
          aria-label="시청자 이름 또는 SOOP 아이디 검색"
        />
      </label>
    </section>

    {loading
      ? <LoadingBlocks />
      : viewerRows.length
        ? <section className="upbo-reference-grid">
          {viewerRows.map(row => <button
            type="button"
            className="upbo-reference-card"
            key={row.person.id}
            onClick={() => setSelectedPersonId(row.person.id)}
            aria-label={`${row.person.soop_name} 업보 상세 보기`}
          >
            <Avatar person={row.person} refreshKey={profileRefreshKey} />
            <strong>{row.person.soop_name}</strong>
            <small>@{row.person.soop_id}</small>
            <em>업보 {row.total}</em>
          </button>)}
        </section>
        : <EmptyState>검색 조건에 맞는 미처리 업보가 없습니다.</EmptyState>}

    {selectedRow && <div
      className="upbo-detail-modal-backdrop"
      role="presentation"
      onMouseDown={event => {
        if (event.currentTarget === event.target) setSelectedPersonId(null)
      }}
    >
      <section className="upbo-detail-modal" role="dialog" aria-modal="true" aria-label={selectedRow.person.soop_name + ' 업보 상세'}>
        <header className="upbo-detail-modal-header">
          <Avatar person={selectedRow.person} refreshKey={profileRefreshKey} />
          <div>
            <strong>{selectedRow.person.soop_name}</strong>
            <small>@{selectedRow.person.soop_id}</small>
          </div>
        </header>

        <div className="upbo-detail-modal-items">
          {[...selectedRow.results]
            .sort((a, b) => Number(b.quantity || 0) - Number(a.quantity || 0) || a.result_label.localeCompare(b.result_label, 'ko'))
            .map(result => {
              const item = result.item_id ? itemMap.get(String(result.item_id)) : items.find(row => row.name === result.result_label)
              const expiry = getExpiryDate(result, item)
              const expiryLabel = formatExpiryDate(expiry)
              return <div className="upbo-detail-modal-row" key={result.id}>
                <div className="upbo-detail-modal-mainline">
                  <span>{result.result_label}</span>
                  <strong>×{result.quantity}</strong>
                </div>
                {expiryLabel && <small className="upbo-detail-modal-expiry">{expiryLabel}</small>}
              </div>
            })}
        </div>

        <footer className="upbo-detail-modal-footer">
          <button type="button" onClick={() => setSelectedPersonId(null)}>닫기</button>
        </footer>
      </section>
    </div>}
  </div>
}
