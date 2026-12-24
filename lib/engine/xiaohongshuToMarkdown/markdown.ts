import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import type { XiaohongshuMediaRef } from './types.ts'

export function convertXiaohongshuHtmlToMarkdown(contentHtml: string, media: XiaohongshuMediaRef[] = []): string {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
  })
  service.use(gfm)
  service.addRule('videoLink', {
    filter: 'video',
    replacement: (_content, node) => {
      const src = (node as { getAttribute?: (name: string) => string | null }).getAttribute?.('src')
      return src ? `\n\n[视频](${src})\n\n` : ''
    },
  })

  const mediaHtml = buildTopMediaHtml(media)
  return service
    .turndown(`${mediaHtml}${contentHtml}`)
    .replace(/\u00a0/g, ' ')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

function buildTopMediaHtml(media: XiaohongshuMediaRef[]): string {
  return orderTopMedia(media)
    .map((item) => {
      const src = escapeHtmlAttribute(item.url)
      if (item.type === 'video') return `<video controls src="${src}"></video>`
      return `<img src="${src}" alt="图片">`
    })
    .join('\n')
}

function orderTopMedia(media: XiaohongshuMediaRef[]): XiaohongshuMediaRef[] {
  const images = media.filter((item) => item.type === 'image')
  const videos = media.filter((item) => item.type === 'video')
  return [...images, ...videos]
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
