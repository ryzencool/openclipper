// Share links carry per-share tracking parameters (who shared, when, from which
// app build). They make the "原文链接" in a clip noisy and leak the sharer's ids,
// while the canonical page only needs a few keys. Strip them per host; unknown
// hosts only lose well-known tracking keys.

type HostRule = {
  host: RegExp
  // Keep only these query keys (everything else is dropped).
  keep?: readonly string[]
  // Drop these keys in addition to the generic tracking list.
  drop?: RegExp
  dropHash?: boolean
}

const GENERIC_TRACKING_RE =
  /^(?:utm_\w+|spm(?:_\w+)?|spm_id_from|from_spmid|fbclid|gclid|dclid|msclkid|igsh|igshid|mc_cid|mc_eid|share_\w+|sharer_\w+|shareid|share_from|sharesource|sharetype|share_source|sharefrom|xhsshare|wechatwid|wechatorigin|tt_from|vd_source|js_challenge|jsc_token|jsc_orig_r)$/i

const HOST_RULES: readonly HostRule[] = [
  // XHS notes need xsec_token/xsec_source to open in a browser.
  { host: /(^|\.)(xiaohongshu\.com|xhslink\.com)$/i, keep: ['xsec_token', 'xsec_source'] },
  // Bilibili: page number and start time are content; the rest is share telemetry.
  { host: /(^|\.)(bilibili\.com|b23\.tv)$/i, keep: ['p', 't'] },
  // WeChat long links are addressed by __biz/mid/idx/sn; short /s/<id> links need nothing.
  { dropHash: true, host: /^mp\.weixin\.qq\.com$/i, keep: ['__biz', 'mid', 'idx', 'sn'] },
  { host: /(^|\.)toutiao\.com$/i, keep: [] },
  // 即刻: ?s= is the sharer's id blob; utm_* app telemetry.
  { host: /(^|\.)(okjike\.com|okjk\.co)$/i, keep: [] },
  { host: /(^|\.)zhihu\.com$/i, drop: /^(?:share_code|utm_psn|utm_id)$/i },
  { host: /(^|\.)csdn\.net$/i, drop: /^share/i },
  // Reddit's bot check appends ?solution=…&js_challenge=1&jsc_token=… to the page it lets through.
  { host: /(^|\.)reddit\.com$/i, drop: /^(?:solution|share_id|rdt|ref|ref_source|ref_campaign)$/i },
  { host: /(^|\.)(youtube\.com|youtu\.be)$/i, drop: /^(?:si|feature|pp)$/i },
  { host: /(^|\.)(x\.com|twitter\.com)$/i, drop: /^(?:s|t|ref_src)$/i },
  { host: /(^|\.)(douyin\.com|iesdouyin\.com)$/i, drop: /^(?:previous_page|from_ssr|enter_from|enter_method|tab_name|did|iid|u_code|timestamp)$/i },
  // 什么值得买 app shares: sharer id, invite code and app build.
  { host: /(^|\.)smzdm\.com$/i, drop: /^(?:zdm_ss|send_by|invite_code)$/i },
  { host: /(^|\.)weibo\.(com|cn)$/i, drop: /^(?:wm|from|sourcetype|weiboauthoruid)$/i },
]

export function cleanSourceUrl(rawUrl: string): string {
  const value = rawUrl.trim()
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return rawUrl
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return rawUrl

  const rule = HOST_RULES.find((candidate) => candidate.host.test(url.hostname))
  // Filter the raw query string so kept values stay byte-identical (no re-encoding).
  const hashStart = value.indexOf('#')
  const firstQuestion = value.indexOf('?')
  const queryStart = hashStart >= 0 && firstQuestion > hashStart ? -1 : firstQuestion
  const base = value.slice(0, queryStart >= 0 ? queryStart : hashStart >= 0 ? hashStart : value.length)
  const query = queryStart >= 0 ? value.slice(queryStart + 1, hashStart > queryStart ? hashStart : value.length) : ''
  let hash = hashStart >= 0 ? value.slice(hashStart) : ''
  const kept = query
    .split('&')
    .filter(Boolean)
    .filter((pair) => {
      const rawKey = pair.split('=')[0] ?? ''
      const key = safeDecode(rawKey)
      const raw = pair.slice(rawKey.length + 1)
      if (rule?.keep) return rule.keep.includes(key) && !(key === 'p' && raw === '1')
      return !(GENERIC_TRACKING_RE.test(key) || rule?.drop?.test(key))
    })
  if (rule?.dropHash) hash = ''
  return `${base}${kept.length ? `?${kept.join('&')}` : ''}${hash}`
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value
  }
}
