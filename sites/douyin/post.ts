// A post of 抖音 as its page's own request gets it.
//
// The post is the web's own `aweme/v1/web/aweme/detail`, which only answers a
// request signed by douyin.com's security script. So the
// post's page is drawn in a web view; the page's own fetch (signed by that
// script) asks for the post, and its answer is left in the page as
// `<script id="atomd-douyin">`.
import { normalizeDouyinUrl } from '../../lib/engine/douyinToMarkdown/url.ts'
import type { MediaContext } from '../../lib/media.ts'
import type { SiteContext } from '../../lib/site.ts'

export const UA =
  'Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
const POST_ID = /\/(?:share\/)?(?:video|note|slides)\/(\d{8,})/
const IMAGE_POST = /\/(?:share\/)?(?:note|slides)\//

export type Json = Record<string, unknown>
export const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
export const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
export const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')

/** The post's id and whether its link says it is an image post; a short link is followed by hand. */
export async function locate(ctx: Pick<SiteContext, 'url' | 'fetch'>): Promise<{ id: string; images: boolean } | null> {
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
if(j&&j.aweme_detail){var e=document.createElement('script');e.type='application/json';e.id='atomd-douyin';e.textContent=JSON.stringify(j.aweme_detail).replace(/</g,'\\\\u003c');(document.head||document.documentElement).appendChild(e)}
}).catch(function(){}).then(function(){setTimeout(function(){s.busy=false},s.tries*400)});
return false})()`
}

// Whether the page checks that a person is there: it holds the answer back until
// someone passes the check.
const CHECK = `(function(){var f=document.querySelector('iframe[src*="verifycenter/captcha"]');return !!f&&f.getBoundingClientRect().height>0})()`

/** The post's page, drawn, with its answer in it. A check is shown to the user when they are there (`seen`), else it ends it. */
export function draw(render: MediaContext['render'], { id, images }: { id: string; images: boolean }, seen = false) {
  return render(`https://www.douyin.com/${images ? 'note' : 'video'}/${id}`, {
    userAgent: 'desktop',
    // A slow phone takes long over a page this heavy.
    timeout: seen ? 30_000 : 15_000,
    ...(seen ? { waitFor: asker(id), show: CHECK } : { waitFor: `${asker(id)}||${CHECK}` }),
  })
}

/** Whether the page still wants a person to pass a check. */
export const checking = (html: string): boolean => /<iframe[^>]*\ssrc="[^"]*verifycenter\/captcha/.test(html)

/** The answer the page's own request left in it. */
export function answered(html: string): Json | null {
  const answer = /<script[^>]*\sid="atomd-douyin"[^>]*>([^<]*)</.exec(html)?.[1]
  if (!answer) return null
  try {
    return obj(JSON.parse(answer))
  } catch {
    return null
  }
}
