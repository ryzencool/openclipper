// Loom: a recording's picture and what its author wrote about it. They are JSON
// in the page's source (`post.ts`).
import { image, settle, summary } from '../../lib/body.ts'
import { obj, str } from '../../lib/json.ts'
import type { Site } from '../../lib/site.ts'
import { idOf, load } from './post.ts'

export default {
  matches: (url) => idOf(url) !== null,
  async read(ctx) {
    const found = await load(ctx)
    if (found === 'none') return null
    if (typeof found === 'string') return { reason: found }
    const { id, video, author } = found
    const text = str(video.description).trim()
    return {
      title: str(video.name),
      author,
      published: str(video.createdAt),
      description: summary(text),
      site: 'Loom',
      url: `https://www.loom.com/share/${id}`,
      markdown: settle([image(str(obj(video.defaultThumbnails).static)), text].filter(Boolean).join('\n\n')),
    }
  },
} satisfies Site
