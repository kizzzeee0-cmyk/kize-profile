const PROFILE_REFRESH_MS = 15 * 60 * 1000

export function normalizeSoopId(id: string) {
  return id.trim()
}

export function soopProfileRefreshKey(now = Date.now()) {
  return Math.floor(now / PROFILE_REFRESH_MS).toString(36)
}

function withRefreshKey(url: string, refreshKey: string) {
  if (!url) return ''
  const separator = url.includes('?') ? '&' : '?'
  return `${url}${separator}namra_profile_v=${encodeURIComponent(refreshKey)}`
}

export function soopProfileCandidates(id: string) {
  const clean = normalizeSoopId(id)
  if (!clean) return []
  const bucket = clean.slice(0, 2).toLowerCase()
  return [
    `https://stimg.sooplive.com/LOGO/${bucket}/${clean}/m/${clean}.webp`,
    `https://profile.img.sooplive.com/LOGO/${bucket}/${clean}/m/${clean}.jpg`,
    `https://profile.img.sooplive.com/LOGO/${bucket}/${clean}/${clean}.jpg`,
  ]
}

export function liveSoopProfileCandidates(id: string, refreshKey = soopProfileRefreshKey()) {
  return soopProfileCandidates(id).map(url => withRefreshKey(url, refreshKey))
}

export function primarySoopProfileUrl(id: string) {
  return soopProfileCandidates(id)[0] || ''
}

export function liveSoopProfileUrl(id: string, refreshKey = soopProfileRefreshKey()) {
  return liveSoopProfileCandidates(id, refreshKey)[0] || ''
}

export function advanceSoopProfileImage(
  img: HTMLImageElement,
  id: string,
  fallbackUrl = '',
  refreshKey = soopProfileRefreshKey(),
) {
  const liveCandidates = liveSoopProfileCandidates(id, refreshKey)
  const candidates = [...liveCandidates]
  const fallback = String(fallbackUrl || '').trim()
  if (fallback && !candidates.includes(fallback)) candidates.push(fallback)

  const index = Number(img.dataset.profileIndex || 0)
  const next = index + 1
  if (next < candidates.length) {
    img.dataset.profileIndex = String(next)
    img.src = candidates[next]
    return true
  }

  img.style.display = 'none'
  const fallbackElement = img.nextElementSibling as HTMLElement | null
  if (fallbackElement) fallbackElement.style.display = 'grid'
  return false
}
