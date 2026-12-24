type CaptureBlockSignal = {
  blocked: boolean
  reason?: string
}

// Genuine full-page anti-bot interstitials. Patterns must be specific enough that
// a normal page's login/SMS widget (which always ships "验证码", "请输入验证码")
// does NOT match — otherwise any missing-content page reads as "blocked". Run this
// only when the content selector is missing.
const CLOUDFLARE_CHALLENGE_RE = /\/cdn-cgi\/challenge-platform\/[^"'\s<>]*orchestrate\/|window\._cf_chl_opt\b/i

const BLOCK_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /(?:网络)?环境(?:存在)?异常|系统(?:检测|监测)到[^。\n]{0,12}异常/, reason: 'environment-anomaly' },
  { pattern: /安全验证|滑块验证|滑动验证|拖动(?:滑块|验证)|完成(?:下方|安全)?验证|开始拖动/, reason: 'verification-challenge' },
  // WeChat desktop/web POC captcha bounce (wappoc_appmsgcaptcha + TCaptcha).
  // The interstitial text is often canvas-drawn, so match the bounce URL / script.
  { pattern: /wappoc_appmsgcaptcha|captcha\.gtimg\.com\/TCaptcha/i, reason: 'verification-challenge' },
  { pattern: /(?:访问|操作|请求)[^。\n]{0,4}(?:过于|太)?频繁/, reason: 'rate-limited' },
  { pattern: /访问被拒绝|Access Denied|Forbidden|account\/unhuman/i, reason: 'access-denied' },
  // Xiaohongshu WAF bounce: /404/sec_*?source=xhs_sec_server&originalUrl=...
  { pattern: /xhs_sec_server|\/404\/sec_[A-Za-z0-9_-]+/i, reason: 'security-interstitial' },
  // Cloudflare managed challenge / Turnstile interstitial (e.g. Archive of Our Own).
  // Match the challenge-page orchestrator (or its _cf_chl_opt config), not a random
  // Turnstile widget on a normal form page, and not the passive
  // /cdn-cgi/challenge-platform/scripts/jsd/ probe Cloudflare injects into ordinary
  // pages. Title "请稍候…" / "Just a moment" alone is too vague.
  { pattern: CLOUDFLARE_CHALLENGE_RE, reason: 'cloudflare-challenge' },
]

export function detectCaptureBlock(input: { html?: string; title?: string; url?: string }): CaptureBlockSignal {
  const haystack = `${input.title ?? ''}\n${input.url ?? ''}\n${input.html ?? ''}`
  if (!haystack.trim()) return { blocked: false }

  for (const { pattern, reason } of BLOCK_PATTERNS) {
    if (pattern.test(haystack)) return { blocked: true, reason }
  }
  return { blocked: false }
}
