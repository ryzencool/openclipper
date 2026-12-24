// App Store apps from Apple's lookup API (itunes.apple.com/lookup), in the
// store's own country: the icon, developer, price, rating, version, the whole
// description, what's new and the screenshots.
import { image, settle, summary, tag } from '../../lib/body.ts'
import type { Site, SiteNote } from '../../lib/site.ts'

type App = {
  kind?: string
  trackName?: string
  trackViewUrl?: string
  artistName?: string
  sellerName?: string
  description?: string
  releaseNotes?: string
  version?: string
  currentVersionReleaseDate?: string
  releaseDate?: string
  formattedPrice?: string
  averageUserRating?: number
  userRatingCount?: number
  primaryGenreName?: string
  genres?: string[]
  fileSizeBytes?: string
  minimumOsVersion?: string
  contentAdvisoryRating?: string
  artworkUrl512?: string
  artworkUrl100?: string
  screenshotUrls?: string[]
  ipadScreenshotUrls?: string[]
  sellerUrl?: string
}

function route(url: string): { country: string; id: string } | null {
  try {
    const u = new URL(url)
    if (!/^(apps|itunes)\.apple\.com$/i.test(u.hostname)) return null
    const id = /\/id(\d+)/.exec(u.pathname)?.[1] ?? u.searchParams.get('id')
    if (!id || !/\/app\//.test(u.pathname)) return null
    const country = /^\/([a-z]{2})\//i.exec(u.pathname)?.[1]?.toLowerCase() ?? 'us'
    return { country, id }
  } catch {
    return null
  }
}

function size(bytes: string | undefined): string {
  const n = Number(bytes)
  if (!n) return ''
  return n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${Math.round(n / (1 << 20))} MB`
}

export default {
  matches: (url) => route(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const r = route(ctx.url)
    if (!r) return null
    const response = await ctx.fetch(`https://itunes.apple.com/lookup?id=${r.id}&country=${r.country}&entity=software,macSoftware`, {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as { results?: App[] }
    const app = (data.results ?? []).find((a) => a.trackName)
    if (!app?.trackName) return null
    const zh = /^zh/i.test(ctx.language)
    const facts = [
      [zh ? '开发者' : 'Developer', app.sellerUrl ? `[${app.artistName ?? app.sellerName}](${app.sellerUrl})` : app.artistName],
      [zh ? '类别' : 'Category', (app.genres ?? [app.primaryGenreName]).filter(Boolean).join(', ')],
      [zh ? '价格' : 'Price', app.formattedPrice],
      [
        zh ? '评分' : 'Rating',
        app.averageUserRating ? `${app.averageUserRating.toFixed(1)} (${(app.userRatingCount ?? 0).toLocaleString('en-US')})` : '',
      ],
      [zh ? '版本' : 'Version', [app.version, app.currentVersionReleaseDate?.slice(0, 10)].filter(Boolean).join(' · ')],
      [zh ? '大小' : 'Size', size(app.fileSizeBytes)],
      [zh ? '最低系统' : 'Requires', app.minimumOsVersion],
      [zh ? '年龄分级' : 'Age rating', app.contentAdvisoryRating],
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join('\n')
    const shots = [...(app.screenshotUrls ?? []), ...(app.ipadScreenshotUrls ?? []).slice(0, app.screenshotUrls?.length ? 0 : 8)]
    const markdown = settle(
      [
        image(app.artworkUrl512 ?? app.artworkUrl100 ?? '', app.trackName),
        facts,
        (app.description ?? '').trim(),
        app.releaseNotes ? `## ${zh ? '新功能' : "What's New"}\n\n${app.releaseNotes.trim()}` : '',
        shots.length ? `## ${zh ? '截图' : 'Screenshots'}\n\n${shots.map((s) => image(s)).join('\n\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    )
    return {
      title: app.trackName,
      author: app.artistName ?? app.sellerName ?? '',
      published: app.releaseDate ?? '',
      description: summary(app.description ?? ''),
      site: 'App Store',
      url: (app.trackViewUrl ?? '').replace(/\?uo=\d+$/, '') || ctx.url,
      tags: [app.primaryGenreName ?? ''].map(tag).filter(Boolean),
      markdown,
    }
  },
} satisfies Site
