const BEIJING_OFFSET_MS = 8 * 3600_000

/** Beijing-time `YYYY-MM-DD HH:mm` for an instant. */
export function formatBeijingDateTime(date: Date): string {
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
}

/** Beijing-time `YYYY-MM-DD` for an instant. */
export function formatBeijingDate(date: Date): string {
  return formatBeijingDateTime(date).slice(0, 10)
}
