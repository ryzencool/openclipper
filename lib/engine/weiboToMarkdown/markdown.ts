import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

export function convertWeiboArticleHtmlToMarkdown(contentHtml: string): string {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
  })
  service.use(gfm)
  service.addRule('weiboLineBreak', {
    filter: 'br',
    replacement: () => '\n\n',
  })

  return service
    .turndown(contentHtml)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
