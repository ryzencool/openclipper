// 抖音: a video keeps its cover and caption (the video itself isn't saved on
// the phone), an image post (图文) its slides and caption.
//
// The post is the web's own `aweme/v1/web/aweme/detail`, which only answers a
// request signed by douyin.com's security script. So the
// post's page is drawn in a web view; the page's own fetch (signed by that
// script) asks for the post, and its answer is left in the page as
// `<script id="atomd-douyin">`. The share page's server-drawn state
// (`_ROUTER_DATA` on iesdouyin.com), which once held the post, is still read
// first when it has it.
import { formatBeijingDateTime } from '../../lib/engine/clipFooter.ts'
import { parseDouyinShareHtml } from '../../lib/engine/douyinToMarkdown/parse.ts'
import { isDouyinUrl, normalizeDouyinUrl } from '../../lib/engine/douyinToMarkdown/url.ts'
import { image, paragraphs, settle, shortTitle, summary, tag } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

const UA =
  'Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
const POST_ID = /\/(?:share\/)?(?:video|note|slides)\/(\d{8,})/
const IMAGE_POST = /\/(?:share\/)?(?:note|slides)\//

type Json = Record<string, unknown>
const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')

/** The post's id and whether its link says it is an image post; a short link is followed by hand. */
async function locate(ctx: SiteContext): Promise<{ id: string; images: boolean } | null> {
  let url = normalizeDouyinUrl(ctx.url)
  for (let hop = 0; hop < 5; hop++) {
    const id = POST_ID.exec(url)?.[1]
    if (id) return { id, images: IMAGE_POST.test(url) }
    let response: Response
    try {
      response = await ctx.fetch(url, { headers: { 'User-Agent': UA }, redirect: 'manual' })
    } catch {
      return null
    }
    const next = response.headers.get('location')
    await response.body?.cancel().catch(() => undefined)
    if (!next) return POST_ID.test(response.url) ? locate({ ...ctx, url: response.url }) : null
    url = new URL(next, url).toString()
  }
  return null
}

// Run in the drawn page until it is true: ask for the post with the page's own
// (signed) fetch, a few times while its security script starts, and leave the
// answer in the page. A post that is gone (`filter_detail`) ends it at once.
function asker(id: string): string {
  return `(function(){
var done=document.getElementById('atomd-douyin');if(done)return true;
var s=window.__atomdDouyin||(window.__atomdDouyin={tries:0,busy:false});
if(s.busy||s.tries>=6)return !s.busy&&s.tries>=6;
s.busy=true;s.tries++;
fetch('/aweme/v1/web/aweme/detail/?device_platform=webapp&aid=6383&channel=channel_pc_web&aweme_id=${id}',{credentials:'include'})
.then(function(r){return r.text()}).then(function(t){
var j=null;try{j=JSON.parse(t)}catch(e){}
if(j&&j.filter_detail&&!j.aweme_detail)s.tries=99;
if(j&&j.aweme_detail){var e=document.createElement('script');e.type='application/json';e.id='atomd-douyin';e.textContent=JSON.stringify(j.aweme_detail);(document.head||document.documentElement).appendChild(e)}
}).catch(function(){}).then(function(){setTimeout(function(){s.busy=false},s.tries*400)});
return false})()`
}

// url_list holds the same picture on several hosts and formats: the original
// (`~noop`), else an unshrunk JPEG; never the watermarked copy.
function bestImage(value: unknown): string {
  const urls = arr(value).map(str).filter((url) => /^https?:\/\//.test(url)).map((url) => url.replace(/^http:/, 'https:'))
  const score = (url: string) =>
    (/~noop\./i.test(url) ? 4 : /~tplv-[^/?]*(?:shrink|resize|\d+p)/i.test(url) ? 0 : 2) + (/\.jpe?g(?:\?|$)/i.test(url) ? 1 : 0) - (/water/i.test(url) ? 10 : 0)
  let best = ''
  for (const url of urls) if (!best || score(url) > score(best)) best = url
  return best
}

// Its topics (`#旅行`, often run together: `#旅行#海边`) leave the caption for
// the note's tags.
const TOPIC = /#([^\s#]{1,30})/g

function caption(text: string): string {
  return text
    .replace(TOPIC, '')
    // What an element the web can't show (a mini-app, a sticker) leaves behind.
    .replace(/[…\.]*\s*版本过低，升级后可展示全部信息/g, '')
    .replace(/\s*[-—–]\s*抖音\s*$/u, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function note(aweme: Json, id: string): SiteNote | null {
  const desc = str(aweme.desc) || str(aweme.caption)
  const tags = [
    ...new Set([
      ...arr(aweme.text_extra).map((extra) => tag(str(obj(extra).hashtag_name))),
      ...[...desc.matchAll(TOPIC)].map((m) => tag(m[1])),
    ]),
  ].filter(Boolean)
  const text = caption(desc)
  const slides = arr(aweme.images).map((slide) => bestImage(obj(slide).url_list)).filter(Boolean)
  const video = obj(aweme.video)
  const cover = bestImage([...arr(obj(video.cover).url_list), ...arr(obj(video.origin_cover).url_list)])
  const pictures = slides.length > 0 ? slides : cover ? [cover] : []
  const markdown = settle([...pictures.map((url) => image(url)), paragraphs(text)].filter(Boolean).join('\n\n'))
  if (!markdown) return null
  const created = Number(aweme.create_time)
  const title = shortTitle(caption(str(aweme.item_title))) || shortTitle(text.split('\n')[0] ?? '') || (slides.length ? '抖音图文' : '抖音视频')
  return {
    title,
    author: str(obj(aweme.author).nickname),
    published: created > 0 ? formatBeijingDateTime(new Date(created * 1000)) : '',
    description: summary(text),
    tags,
    site: '抖音',
    url: `https://www.douyin.com/${slides.length ? 'note' : 'video'}/${str(aweme.aweme_id) || id}`,
    markdown,
  }
}

/** The post as the drawn page left it, or found in the page's own state. */
function fromPage(html: string, id: string): Json | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const asked = doc.getElementById('atomd-douyin')?.textContent
  if (asked) {
    try {
      return obj(JSON.parse(asked))
    } catch {
      // Below.
    }
  }
  const state = doc.getElementById('RENDER_DATA')?.textContent
  if (!state) return null
  let data: unknown
  try {
    data = JSON.parse(decodeURIComponent(state))
  } catch {
    return null
  }
  const seen = new Set<unknown>()
  const find = (node: unknown, depth: number): Json | null => {
    if (!node || typeof node !== 'object' || seen.has(node) || depth > 12) return null
    seen.add(node)
    const record = node as Json
    if (str(record.aweme_id ?? record.awemeId) === id && (record.desc != null || record.images != null)) return record
    for (const child of Object.values(record)) {
      const found = find(child, depth + 1)
      if (found) return found
    }
    return null
  }
  return find(data, 0)
}

async function fromSharePage(ctx: SiteContext, id: string): Promise<SiteNote | null> {
  try {
    const response = await ctx.fetch(`https://www.iesdouyin.com/share/video/${id}/`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
    })
    if (!response.ok) return null
    const html = await response.text()
    if (!/"item_list"\s*:\s*\[\s*\{/.test(html)) return null
    const post = parseDouyinShareHtml(html, { sourceUrl: `https://www.douyin.com/video/${id}` })
    const tags = [...new Set([...post.description.matchAll(TOPIC)].map((m) => tag(m[1])).filter(Boolean))]
    const text = caption(post.description)
    const pictures = post.kind === 'images' ? post.images.map((slide) => slide.url) : [post.thumbnailUrl ?? '']
    const markdown = settle([...pictures.filter(Boolean).map((url) => image(url)), paragraphs(text)].filter(Boolean).join('\n\n'))
    if (!markdown) return null
    return {
      title: shortTitle(text.split('\n')[0] ?? '') || post.title,
      author: post.author,
      published: post.publishTime,
      description: summary(text),
      tags,
      site: '抖音',
      url: post.sourceUrl,
      markdown,
    }
  } catch {
    return null
  }
}

export default {
  matches: (url) => isDouyinUrl(normalizeDouyinUrl(url)),
  async read(ctx) {
    const post = await locate(ctx)
    if (!post) return null
    const shared = await fromSharePage(ctx, post.id)
    if (shared) return shared
    const page = await ctx.render(`https://www.douyin.com/${post.images ? 'note' : 'video'}/${post.id}`, {
      userAgent: 'desktop',
      waitFor: asker(post.id),
      timeout: 15_000,
    })
    const aweme = page ? fromPage(page.html, post.id) : null
    return aweme ? note(aweme, post.id) : null
  },
} satisfies Site
