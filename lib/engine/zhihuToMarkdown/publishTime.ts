// "发布于 2025-12-03 14:07・河北" -> "2025-12-03 14:07" (drop the label and the IP-location suffix).
export function cleanZhihuPublishTime(value: string): string {
  return value
    .replace(/^(?:发布于|编辑于)\s*/, '')
    .replace(/\s*[・·]\s*(?:IP\s*属地\s*)?[^\d\s]{1,12}$/u, '')
    .trim()
}
