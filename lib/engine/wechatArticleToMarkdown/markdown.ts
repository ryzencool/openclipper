import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import { extractHtmlTablesToMarkdown, restoreTablePlaceholders } from '../markdownTables.ts'
import { useFlatInlineFormatting } from '../turndownInlineFormatting.ts'
import type { WechatCodeBlock } from './types.ts'

export function convertWechatContentHtmlToMarkdown(contentHtml: string, codeBlocks: WechatCodeBlock[] = []): string {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
  })
  service.use(gfm)
  useFlatInlineFormatting(service)

  const { html, tables } = extractHtmlTablesToMarkdown(contentHtml, service)

  let markdown = service.turndown(html)
  for (const [index, block] of codeBlocks.entries()) {
    markdown = markdown.replace(`CODEBLOCK-PLACEHOLDER-${index}`, formatCodeBlock(block))
  }
  markdown = restoreTablePlaceholders(markdown, tables)

  return markdown
    .replace(/\u00a0/g, ' ')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

function formatCodeBlock(block: WechatCodeBlock): string {
  const fence = longestBacktickFence(block.code)
  return `\n${fence}${block.lang}\n${block.code.trimEnd()}\n${fence}\n`
}

function longestBacktickFence(code: string): string {
  const longest = Math.max(2, ...Array.from(code.matchAll(/`+/g), (match) => match[0]?.length ?? 0))
  return '`'.repeat(longest + 1)
}
