// Removes the self-promotion boilerplate that authors append to (or prepend to)
// articles: follow / like / share calls to action, QR-code and group invites,
// "往期推荐" link lists, reprint / copyright notices and explicit ad markers.
//
// Principle: better to leave junk than to delete content.
// - Only the tail region (scanned backwards from the end) and the first few
//   paragraphs are considered; the backward scan stops at the first paragraph
//   that looks like real content.
// - Exception: a standalone prev/next nav line (上一篇 / NEXT / Previous / …)
//   is site chrome even in the middle of the body, so those exact lines are
//   stripped anywhere. Real sentences that only mention the words stay.
// - A paragraph is only removed on a strong phrase match AND a length limit;
//   a single keyword ("关注", "版权", "打赏") never suffices.
// - Images / decorations / link lists are only removed when they come after a
//   matched paragraph in the tail (QR codes, name cards, "往期推荐" lists).
// - Attribution lines (来源/编辑/审核/题图 ...) are kept.
// - If the removal would take too much of the body, nothing is removed.

type BoilerplateProfile = 'wechat' | 'generic'

type BoilerplateRemoval = {
  kind: BoilerplateKind
  position: 'head' | 'tail' | 'ad' | 'mid'
  text: string
}

type BoilerplateKind =
  | 'follow'
  | 'engage'
  | 'qrcode'
  | 'group'
  | 'related'
  | 'copyright'
  | 'reward'
  | 'ad'
  | 'image'
  | 'decoration'
  | 'link-list'

type BoilerplateResult = { markdown: string; removed: BoilerplateRemoval[] }

type Paragraph = { start: number; end: number; raw: string; fenced: boolean }
type Verdict =
  | { type: 'strip'; kind: BoilerplateKind }
  | { type: 'follower'; kind: BoilerplateKind } // removable only after a strip paragraph
  | { type: 'keep' } // transparent: scan continues, never removed
  | { type: 'content' }

const MAX_TAIL_SCAN = 25
const MAX_SHORT_UNKNOWN = 2
const MAX_REMOVED_RATIO = 0.35
const MAX_REMOVED_CHARS = 3000
const CTA_MAX = 120
const NOTICE_MAX = 400

// --- strong phrases ---------------------------------------------------------
const FOLLOW_RES: RegExp[] = [
  /(点击|点一下|点|戳|长按)\s*(一下)?\s*(上方|下方|下面|上面|文末|底部|标题下方?)?\s*(的)?\s*(蓝字|蓝色字体?|小?卡片|名片|公众号名片|头像|公众号|[“"「【][^”"」】]{1,16}[”"」】])\s*[，,、]?\s*(一键)?\s*(关注|设为?星标|加星标|置顶)/,
  /(欢迎|记得|请|别忘了?|可以|随手|顺手|求|帮忙|麻烦)\s*(点个?|加个?|给个?)?\s*关注\s*(我|我们|一下|本号|公众号|[「“【]|$|[~～!！。，,]|[^\s，。！？]{1,16}(公众号|吧|哦|呀|～|~|!|！))/,
  /^(欢迎|记得)?关注\s*[「“【]?[^，。！？\s]{1,20}[」”】]?\s*[!！~～，,。]?$/,
  /关注(我|我们|本号|公众号)[^。！？]{0,30}(第一时间|获取|不错过|每天|每周|持续|分享|干货|更新|带你|了解更多|看更多)/,
  /持续关注\s*[【「“]/,
  /(设为|设置为?|加为?|标为?|添加)\s*(星标|⭐)|星标\s*⭐|置顶\s*[（(]?\s*标星|加星标|标星公众号|(?<!点)击星标/,
  /(加|点|给)?个?关注[，,、]?\s*(不迷路|不走丢)/,
  /^[^。！？]{0,12}点击\s*关注[^。！？]{0,6}$/,
  /星标关注|^推荐关注/,
  /^(点击|戳)\s*[「“"]?阅读原文[」”"]?[^。！？]{0,12}$/,
]
const ENGAGE_RES: RegExp[] = [
  /一键三连|三连击?(吧|哦|走起|支持)?|点赞.{0,4}在看|在看.{0,4}(点赞|转发|分享)|点个?赞.{0,8}(转发|分享|收藏|在看)/,
  /(关注|点赞|在看|转发|分享)[、和及与·\s]{1,3}.{0,12}(就是|是对).{0,10}(最大|支持|动力)/,
  /(你的|您的)(支持|鼓励|关注)[^。]{0,6}(是|就是)[^。]{0,8}(最大|更新|更文|持续|坚持|前进|创作)[^。]{0,4}(动力|支持)/,
  /(若|如果)?喜欢[^。]{0,6}点个?赞/,
  /^(点赞|在看|转发|分享|收藏|关注)([\s、·|｜/]+(点赞|在看|转发|分享|收藏|关注))+$/,
  /喜欢就(点|点击|给)|点点?\s*[「“"]?\s*(赞|在看)\s*[」”"]?.{0,12}(支持|让更多|鸡腿|鼓励|收到)|(点|点击)\s*[「“"]?在看[」”"]?\s*[，,]?\s*让/,
  /(转发|分享)(给|到).{0,12}(朋友|需要的人|身边的?人|家人|朋友圈)/,
  /加鸡腿/,
  /^(点点?|点个|戳个?|给个|随手点个?)\s*[「“"]?\s*(赞|在看|喜欢|小心心)\s*[」”"]?\s*(?:[!！~～👍❤]|\u{FE0F})*$/u,
]
const LEAD_IN_RE = /^(如果|若|要是)?(你|您)?(觉得|认为)?(今天|这篇|本文|文章|内容|这期|本期)?(文章|内容)?.{0,10}(有用|有收获|不错|有帮助|有启发|喜欢)[，,。！!~～…]*$/
const QR_RES: RegExp[] = [
  /(长按|扫描|扫码|扫一扫|识别).{0,10}(二维码|关注|加入|添加|进群|入群|领取|咨询|报名|加我)/,
  /(二维码|下方码|下图码).{0,8}(关注|加入|进群|添加|领取)/,
]
const GROUP_RES: RegExp[] = [
  /(加入|进|入)\s*(我们的?|粉丝|读者|交流|技术|学习|社|微信|官方|[^\s，。]{1,10})?\s*(群|社群)(?!体)/,
]
const GROUP_ACTION_RE = /(添加|加(?!入)|联系|扫|备注|拉你|回复|输入|小助手|小编|助理|微信|v信|V信|\bV\b|\bv\b)/
const GROUP_INVITE_RE = /^欢迎加入.{0,24}(群|社群|社区)[!！。~～]?$/
const CONTACT_RE = /(加|添加|联系)\s*(我的?|小编|作者|助理|小助手)?\s*(微信|V|v|wx|vx|VX)\s*[:：]?\s*[（(]?[A-Za-z][A-Za-z0-9_-]{4,}/
const COPYRIGHT_RES: RegExp[] = [
  /转载请|如需转载|转载需|转载开白|开白请|授权转载|未经[^。]{0,12}(授权|许可|允许)[^。]{0,16}(转载|使用|复制|摘编|禁止)|禁止转载|谢绝转载|严禁转载/,
  /版权(归|所有|声明|说明)|著作权归|侵删|如有侵权|若有侵权|侵权请?联系|涉及版权问题|版权问题请/,
  /(不代表|仅代表)[^。]{0,10}(本号|本平台|本公众号|本站|平台|[^\s。]{1,8})立场/,
  /投稿或寻求报道|商务合作[，,：:]?\s*请?(联系|添加)/,
]
const REWARD_RE = /(赞赏|打赏)/
const REWARD_CTA_RE = /(喜欢|觉得|支持|鼓励|请|欢迎|随意|一杯|作者|码)/
const RELATED_HEADER_RE =
  /^(往期|推荐阅读|相关阅读|延伸阅读|精选回顾|历史文章|热门文章|猜你喜欢|往期精选|往期回顾|往期推荐|往期切片|往期文章|近期热文|热文推荐|精彩回顾|更多阅读|阅读推荐)[^，。！？]{0,8}[:：|丨]?$/
const AD_MARKER_RE = /^[—\-–\s·]*(广告|推广|AD)[—\-–\s·]*$/i
const AD_LEAD_RE = /(▼|👇|点下图|点击下图|戳下图|点击图片|点图)/
const DECORATION_RE =
  /^([-—–_~·•\s]*(END|THE\s*END|©\s*THE\s*END|完|全文完|-完-)[-—–_~·•\s]*|(?:[↓▼👇⬇☝👆\s]|\u{FE0F}|[\u{1F3FB}-\u{1F3FF}])+|[*\-_ ]{3,}|(?:[♥◎★☆❤💗👍\s]|\u{FE0F}|[\u{1F3FB}-\u{1F3FF}])+|赞|在看|收藏|分享|点赞|转发|喜欢|华丽丽的分割线|分割线)$/iu
const CREDIT_RE =
  /^(来源|文章来源|资料来源|内容来源|图片(来源)?|题图|配图|封面|作者|文|编辑|责编|责任编辑|校对|审核|审校|排版|美编|制作|主播|编辑排版|监制|出品|策划|撰文|摄影|翻译|编译|整理|参考(资料|链接|文献)?|原文|项目地址|开源地址|仓库地址|GitHub)\s*[|｜:：/／]/i
const PROVENANCE_RE = /(转载自|来源于|来自|出自|原载于|原文载于|首发于|发布于|原创\/授权)/
const MIXED_CONTENT_RE = /(\d{4}\s*年|写于|全文完)/
const HASHTAG_LINE_RE = /^(#[^#\s]+#?\s*)+$/
const QR_IMAGE_HINT_RE = /(二维码|qrcode|qr_code|qr-code|名片|赞赏码|收款码|关注|扫码)/i

const HEAD_PARAGRAPHS = 3
const HEAD_MAX = 80
// A standalone "上一篇：标题" / "下一页 Title" / "NEXT" / "Previous" line is
// site chrome, even when the title is long. Keep real paragraphs that only
// mention those words in passing ("下一篇我们讲了…", "Next steps").
const ARTICLE_NAV_RE =
  /^(上一篇|下一篇|上一页|下一页|上一章|下一章|上一节|下一节|返回顶部|回到顶部|返回首页|previous(?:\s+(?:post|article|page))?|next(?:\s+(?:post|article|page))?|prev|«\s*prev|next\s*»)(\s*[:：]|\s*$)/i
const ARTICLE_NAV_MAX = 200

function isArticleNav(text: string): boolean {
  if (!ARTICLE_NAV_RE.test(text) || text.length > ARTICLE_NAV_MAX) return false
  // Two or more sentence-ending marks: this is discussion, not a nav line.
  return (text.match(/[。！？]/g) ?? []).length < 2
}

export function stripClipBoilerplate(markdown: string, profile: BoilerplateProfile = 'generic'): BoilerplateResult {
  const paragraphs = splitParagraphs(markdown)
  if (paragraphs.length < 3) return { markdown, removed: [] }
  const totalChars = paragraphs.reduce((sum, p) => sum + plainText(p.raw).length, 0)

  const remove = new Map<number, BoilerplateRemoval>()
  collectTail(paragraphs, remove)
  collectHead(paragraphs, remove)
  if (profile === 'wechat') collectAds(paragraphs, remove)
  collectMidNav(paragraphs, remove)
  if (!remove.size) return { markdown, removed: [] }

  // Never remove everything the reader came for.
  const removedChars = [...remove.keys()].reduce((sum, index) => sum + plainText(paragraphs[index]!.raw).length, 0)
  const keptParagraphs = paragraphs.filter((_, index) => !remove.has(index))
  const keptText = keptParagraphs.reduce((sum, p) => sum + plainText(p.raw).length, 0)
  if (
    removedChars > MAX_REMOVED_CHARS ||
    (totalChars > 0 && removedChars / totalChars > MAX_REMOVED_RATIO) ||
    keptText < 80 ||
    !keptParagraphs.some((p) => !isImageOnly(p.raw))
  )
    return { markdown, removed: [] }

  let output = ''
  let cursor = 0
  const ordered = [...remove.keys()].sort((a, b) => a - b)
  for (const index of ordered) {
    const paragraph = paragraphs[index]!
    output += markdown.slice(cursor, paragraph.start)
    cursor = paragraph.end
  }
  output += markdown.slice(cursor)
  return {
    markdown: output.replace(/\n{3,}/g, '\n\n').trim(),
    removed: ordered.map((index) => remove.get(index)!),
  }
}

function collectTail(paragraphs: Paragraph[], remove: Map<number, BoilerplateRemoval>): void {
  // Walk backwards, remembering verdicts, until real content.
  const zone: Array<{ index: number; verdict: Verdict }> = []
  let shortUnknown = 0
  for (let index = paragraphs.length - 1; index >= Math.max(1, paragraphs.length - MAX_TAIL_SCAN); index -= 1) {
    let verdict = classify(paragraphs[index]!, 'tail')
    if (verdict.type === 'content' && isShortSignature(paragraphs[index]!.raw) && shortUnknown < MAX_SHORT_UNKNOWN) {
      shortUnknown += 1
      verdict = { type: 'keep' }
    }
    if (verdict.type === 'content') break
    zone.unshift({ index, verdict })
  }
  const firstStrip = zone.findIndex((entry) => entry.verdict.type === 'strip')
  if (firstStrip < 0) return
  // A QR code / name card / reward code image just above the call to action.
  for (const entry of zone.slice(0, firstStrip))
    if (entry.verdict.type === 'follower' && entry.verdict.kind === 'image' && boilerplateImageHint(paragraphs[entry.index]!.raw))
      remove.set(entry.index, { kind: 'qrcode', position: 'tail', text: paragraphs[entry.index]!.raw })
  let lastStrip: BoilerplateKind | null = null
  for (const entry of zone.slice(firstStrip)) {
    if (entry.verdict.type === 'strip') lastStrip = entry.verdict.kind
    if (entry.verdict.type !== 'strip' && entry.verdict.type !== 'follower') continue
    // Link lists go only under a "往期推荐"-style header; reference lists stay.
    if (
      entry.verdict.type === 'follower' &&
      entry.verdict.kind === 'link-list' &&
      lastStrip !== 'related' &&
      !isBareUrlLinkList(paragraphs[entry.index]!.raw)
    )
      continue
    remove.set(entry.index, { kind: entry.verdict.kind, position: 'tail', text: paragraphs[entry.index]!.raw })
  }
}

function collectHead(paragraphs: Paragraph[], remove: Map<number, BoilerplateRemoval>): void {
  for (let index = 0; index < Math.min(HEAD_PARAGRAPHS, paragraphs.length - 1); index += 1) {
    const paragraph = paragraphs[index]!
    if (paragraph.fenced) return
    const text = plainText(paragraph.raw)
    if (!text) continue
    if (isArticleNav(text)) {
      remove.set(index, { kind: 'related', position: 'head', text: paragraph.raw })
      continue
    }
    if (text.length > HEAD_MAX) continue
    const kind = matchFollowOrEngage(text)
    if (kind) remove.set(index, { kind, position: 'head', text: paragraph.raw })
  }
}

// "—广告—" marker plus the short "点下图…▼" lead lines right above it.
function collectAds(paragraphs: Paragraph[], remove: Map<number, BoilerplateRemoval>): void {
  paragraphs.forEach((paragraph, index) => {
    if (paragraph.fenced || !AD_MARKER_RE.test(plainText(paragraph.raw))) return
    remove.set(index, { kind: 'ad', position: 'ad', text: paragraph.raw })
    const lead: number[] = []
    for (let back = index - 1; back >= Math.max(0, index - 3); back -= 1) {
      const text = plainText(paragraphs[back]!.raw)
      if (paragraphs[back]!.fenced || text.length > 40) break
      lead.unshift(back)
      if (AD_LEAD_RE.test(text)) {
        for (const leadIndex of lead) remove.set(leadIndex, { kind: 'ad', position: 'ad', text: paragraphs[leadIndex]!.raw })
        break
      }
    }
  })
}

// Standalone prev/next lines also appear mid-article as section dividers
// (a bold "NEXT" plus a chevron, or "Previous" above 往期推荐). Head/tail
// collection already handles the edges; this only adds leftover matches.
function collectMidNav(paragraphs: Paragraph[], remove: Map<number, BoilerplateRemoval>): void {
  paragraphs.forEach((paragraph, index) => {
    if (remove.has(index) || paragraph.fenced) return
    const text = plainText(paragraph.raw)
    if (text && isArticleNav(text)) remove.set(index, { kind: 'related', position: 'mid', text: paragraph.raw })
  })
}

function classify(paragraph: Paragraph, position: 'tail'): Verdict {
  void position
  if (paragraph.fenced) return isFencedSignOff(paragraph.raw) ? { type: 'strip', kind: 'engage' } : { type: 'content' }
  if (isImageOnly(paragraph.raw)) return { type: 'follower', kind: 'image' }
  const text = plainText(paragraph.raw)
  // A "下一篇：[标题](url)" line is also a one-link list; classify it as nav
  // chrome before the generic link-list follower rule, or the tail scan
  // would leave it without a related header.
  if (text && isArticleNav(text)) return { type: 'strip', kind: 'related' }
  if (isLinkList(paragraph.raw)) return { type: 'follower', kind: 'link-list' }
  if (!text) return { type: 'follower', kind: 'decoration' }
  if (DECORATION_RE.test(text)) return { type: 'follower', kind: 'decoration' }
  if (AD_MARKER_RE.test(text)) return { type: 'strip', kind: 'ad' }
  if (text.length <= 40 && RELATED_HEADER_RE.test(text)) return { type: 'strip', kind: 'related' }
  // Attribution and provenance stay, even when they mention copyright.
  if (text.length <= 80 && (CREDIT_RE.test(text) || HASHTAG_LINE_RE.test(text))) return { type: 'keep' }
  if (PROVENANCE_RE.test(text)) return { type: 'keep' }
  // Numbered items and paragraphs carrying authorship/dates are part of the text.
  if (/^\d+\s*[、.．]/.test(text) || MIXED_CONTENT_RE.test(text)) return { type: 'content' }

  if (text.length <= NOTICE_MAX && COPYRIGHT_RES.some((re) => re.test(text))) return { type: 'strip', kind: 'copyright' }
  if (text.length <= CTA_MAX) {
    const kind = matchFollowOrEngage(text)
    if (kind) return { type: 'strip', kind }
    if (QR_RES.some((re) => re.test(text))) return { type: 'strip', kind: 'qrcode' }
    if (GROUP_INVITE_RE.test(text) || (GROUP_RES.some((re) => re.test(text)) && GROUP_ACTION_RE.test(text)))
      return { type: 'strip', kind: 'group' }
    if (CONTACT_RE.test(text)) return { type: 'strip', kind: 'group' }
    if (text.length <= 80 && REWARD_RE.test(text) && REWARD_CTA_RE.test(text)) return { type: 'strip', kind: 'reward' }
    if (text.length <= 30 && LEAD_IN_RE.test(text)) return { type: 'strip', kind: 'engage' }
  }
  return { type: 'content' }
}

function matchFollowOrEngage(text: string): BoilerplateKind | null {
  if (FOLLOW_RES.some((re) => re.test(text))) return 'follow'
  if (ENGAGE_RES.some((re) => re.test(text))) return 'engage'
  return null
}

// --- paragraph helpers --------------------------------------------------------

function splitParagraphs(markdown: string): Paragraph[] {
  const paragraphs: Paragraph[] = []
  const lines = markdown.split('\n')
  let offset = 0
  let current: { start: number; lines: string[]; fenced: boolean } | null = null
  let fence: string | null = null
  const flush = (end: number) => {
    if (current && current.lines.some((line) => line.trim()))
      paragraphs.push({ end, fenced: current.fenced, raw: current.lines.join('\n'), start: current.start })
    current = null
  }
  for (const line of lines) {
    const lineEnd = offset + line.length + 1
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      current!.lines.push(line)
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length).trim()) {
        fence = null
      }
      offset = lineEnd
      continue
    }
    if (marker) {
      if (!current) current = { fenced: true, lines: [], start: offset }
      current.fenced = true
      current.lines.push(line)
      fence = marker
      offset = lineEnd
      continue
    }
    if (!line.trim()) {
      flush(offset)
    } else {
      if (!current) current = { fenced: false, lines: [], start: offset }
      current.lines.push(line)
    }
    offset = lineEnd
  }
  flush(Math.min(offset, markdown.length))
  return paragraphs
}

const IMAGE_RE = /!\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g

function isImageOnly(raw: string): boolean {
  if (!raw.includes('![')) return false
  const rest = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[(!\[(?:\\.|[^\]\\])*\]\([^)]*\))\]\([^)]*\)/g, '$1')
    .replace(IMAGE_RE, '')
    .replace(/[*_\s]/g, '')
  return rest.length === 0
}

// A paragraph made only of links (optionally "标签丨[title](url)") — typical of
// "往期推荐" lists.
function isLinkList(raw: string): boolean {
  const lines = raw.split('\n').filter((line) => line.trim())
  return (
    lines.length > 0 &&
    lines.every((line) => {
      const stripped = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/[*_]/g, '').trim()
      const withoutLinks = stripped.replace(/\[(?:\\.|[^\]\\])*\]\([^)]*\)/g, '').trim()
      return stripped !== withoutLinks && withoutLinks.length <= 8
    })
  )
}

function isShortSignature(raw: string): boolean {
  const text = plainText(raw)
  return text.length > 0 && text.length <= 24 && !/[。！？!?，,；;：:]/.test(text)
}

function plainText(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(IMAGE_RE, '')
    .replace(/\[((?:\\.|[^\]\\])*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>)\s*/gm, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>])/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function boilerplateImageHint(raw: string): boolean {
  for (const match of raw.matchAll(IMAGE_RE)) if (QR_IMAGE_HINT_RE.test(`${match[1]} ${match[2]} ${match[3] ?? ''}`)) return true
  return false
}

// WeChat sign-off art typed into a code block ("全 文 完❖ / 欢 迎 分 享 到 朋 友 圈 /
// ❖喜欢就“点赞”＋“在看” / ↓"): every line, unspaced, is a decoration or CTA.
function isFencedSignOff(raw: string): boolean {
  const lines = raw.split('\n')
  if (!/^\s{0,3}(`{3,}|~{3,})\s*$/.test(lines[0] ?? '')) return false
  const body = lines.slice(1).filter((line) => !/^\s{0,3}(`{3,}|~{3,})\s*$/.test(line)).map((line) => line.replace(/[\s❖◆◇■□●○✦✧❀✿]+/g, ''))
  const filled = body.filter(Boolean)
  return (
    filled.length > 0 &&
    filled.length <= 6 &&
    filled.every((text) => text.length <= 30 && (DECORATION_RE.test(text) || /^(全文完|完)$/.test(text) || matchFollowOrEngage(text) !== null))
  )
}

// Related-article cards whose titles were lost: "[https://mp.weixin…](same url)".
function isBareUrlLinkList(raw: string): boolean {
  const links = [...raw.matchAll(/\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)/g)]
  return links.length > 0 && links.every((link) => /^https?:/.test(link[1]!.replace(/\\/g, '')))
}
