import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

export function convertZcoolHtmlToMarkdown(contentHtml: string): string {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
  })
  service.use(gfm)
  service.addRule('zcoolVideoLink', {
    filter: 'video',
    replacement: (_content, node) => {
      const src = (node as { getAttribute?: (name: string) => string | null }).getAttribute?.('src')
      return src ? `\n\n[视频](${src})\n\n` : ''
    },
  })

  return service
    .turndown(contentHtml)
    .replace(/\u00a0/g, ' ')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}
