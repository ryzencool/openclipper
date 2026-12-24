export function extractWechatPublishTime(html: string): string {
  const jsDecoded = html.match(/create_time\s*:\s*JsDecode\('([^']+)'\)/)
  if (jsDecoded?.[1]) return formatCreateTimeValue(jsDecoded[1])

  const quoted = html.match(/create_time\s*:\s*'(\d+)'/)
  if (quoted?.[1]) return formatUnixTimestamp(Number.parseInt(quoted[1], 10))

  const assigned = html.match(/create_time\s*[:=]\s*["']?(\d+)["']?/)
  if (assigned?.[1]) return formatUnixTimestamp(Number.parseInt(assigned[1], 10))

  return ''
}

function formatCreateTimeValue(value: string): string {
  const timestamp = Number.parseInt(value, 10)
  return Number.isFinite(timestamp) && timestamp > 0 ? formatUnixTimestamp(timestamp) : value
}

function formatUnixTimestamp(timestamp: number): string {
  const chinaOffsetSeconds = 8 * 60 * 60
  const date = new Date((timestamp + chinaOffsetSeconds) * 1000)
  return date.toISOString().slice(0, 19).replace('T', ' ')
}
