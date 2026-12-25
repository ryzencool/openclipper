// Twitch: a clip's picture, title and whose stream it is of, by the site's own
// API (`post.ts`): its page is empty without its scripts.
import { image, tag } from '../../lib/body.ts'
import { obj, str } from '../../lib/json.ts'
import type { Site } from '../../lib/site.ts'
import { channelOf, load, slugOf } from './post.ts'

export default {
  matches: (url) => slugOf(url) !== null,
  async read(ctx) {
    const found = await load(ctx)
    if (found === 'none') return null
    if (typeof found === 'string') return { reason: found }
    const { slug, clip } = found
    const game = tag(str(obj(clip.game).displayName))
    return {
      title: str(clip.title).trim() || `Clip of ${channelOf(clip)}`,
      author: channelOf(clip),
      published: str(clip.createdAt),
      tags: game ? [game] : [],
      site: 'Twitch',
      url: `https://clips.twitch.tv/${slug}`,
      markdown: image(str(clip.thumbnailURL)),
    }
  },
} satisfies Site
