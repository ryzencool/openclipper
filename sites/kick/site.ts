// Kick: a clip's picture, title and whose stream it is of, by the site's own API
// (`post.ts`): its page is empty without its scripts.
import { image, tag } from '../../lib/body.ts'
import { obj, str } from '../../lib/json.ts'
import type { Site } from '../../lib/site.ts'
import { idOf, load } from './post.ts'

export default {
  matches: (url) => idOf(url) !== null,
  async read(ctx) {
    const found = await load(ctx)
    if (found === 'none') return null
    if (typeof found === 'string') return { reason: found }
    const { id, clip } = found
    const { username, slug } = obj(clip.channel)
    const category = tag(str(obj(clip.category).name))
    return {
      title: str(clip.title).trim() || `Clip of ${str(username)}`,
      author: str(username),
      published: str(clip.created_at),
      tags: category ? [category] : [],
      site: 'Kick',
      url: `https://kick.com/${str(slug)}/clips/${id}`,
      markdown: image(str(clip.thumbnail_url)),
    }
  },
} satisfies Site
