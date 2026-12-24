import type { FetchLike } from '../net/fetchWithTimeout.ts'
import { fetchBilibiliArticle, fetchBilibiliDynamic, fetchBilibiliOpusPage, resolveB23Url, type BilibiliApiOptions } from './api.ts'
import { interpretBilibiliDynamic, parseBilibiliArticle, parseBilibiliOpusPage, type BilibiliPost } from './post.ts'
import { parseBilibiliPostRef, type BilibiliPostRef } from './url.ts'

const B23_HOST_RE = /(^|\.)b23\.tv$/i

type BilibiliTarget = { kind: 'post'; ref: BilibiliPostRef; url: string } | { kind: 'video'; url: string }

/**
 * Video or 图文/动态/专栏? Direct URLs are decided by their path; a b23.tv
 * short link by its redirect target. Anything unresolved is taken for a video
 * under its original URL.
 */
export async function resolveBilibiliTarget(url: string, options: { fetcher: FetchLike }): Promise<BilibiliTarget> {
  const direct = parseBilibiliPostRef(url)
  if (direct) return { kind: 'post', ref: direct, url }
  if (isB23(url)) {
    const target = await resolveB23Url(url, options)
    if (target) {
      const ref = parseBilibiliPostRef(target)
      if (ref) return { kind: 'post', ref, url: target }
      // Video (or other bilibili URL): the normalized redirect, not a locale
      // share page (/zh-Hans/...).
      return { kind: 'video', url: target }
    }
  }
  return { kind: 'video', url }
}

/** Fetch and render a 图文/动态/专栏; null when the dynamic is really a video (use the video path). */
export async function loadBilibiliPost(ref: BilibiliPostRef, options: BilibiliApiOptions): Promise<BilibiliPost | null> {
  if (ref.kind === 'article') return parseBilibiliArticle(await fetchBilibiliArticle(ref.id, options), ref.id)
  const resolution = interpretBilibiliDynamic(await fetchBilibiliDynamic(ref.id, options))
  if (resolution.type === 'video') return null
  if (resolution.type === 'post') return resolution.post
  // 投稿专栏 opus: the opus web page renders the full body, while the column view
  // API often answers "too frequent" (-509). So the page first, the API only
  // when the page has no readable opus content.
  const fromPage = parseBilibiliOpusPage(await fetchBilibiliOpusPage(ref.id, options), ref.id)
  if (fromPage) return fromPage
  return parseBilibiliArticle(await fetchBilibiliArticle(resolution.articleId, options), resolution.articleId)
}

function isB23(url: string): boolean {
  try {
    return B23_HOST_RE.test(new URL(url).hostname)
  } catch {
    return false
  }
}
