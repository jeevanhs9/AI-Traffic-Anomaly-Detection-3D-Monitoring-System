export function formatClock(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(date)
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(date)
}

export function formatLocation(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  imageLocation?: Record<string, unknown> | null,
): string {
  if (typeof latitude === 'number' && typeof longitude === 'number') {
    return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
  }
  if (imageLocation) {
    const x = imageLocation.x ?? imageLocation.center_x
    const y = imageLocation.y ?? imageLocation.center_y
    if (typeof x === 'number' && typeof y === 'number') return `Image ${Math.round(x)}, ${Math.round(y)}`
  }
  return 'Location unavailable'
}

export function displayMetric(value: number | null | undefined, decimals = 0): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(decimals) : '—'
}
