import { load, type Query, type Selection } from '../dom.ts'
import type TurndownService from 'turndown'

// turndown-plugin-gfm only converts tables whose first row is an all-<th> heading
// row; everything else it keeps verbatim as raw HTML. Articles from WeChat (and other
// CMS exports) build tables with <td> header rows and pack each cell with block-level
// <p> markup, so those tables would otherwise land in the note as a literal <table …>
// blob. Pre-render real data tables to Markdown and unwrap layout tables (1-column
// wrappers, 1-row cards, nested decorative boxes) to their cell contents.
const PLACEHOLDER_PREFIX = 'TABLE-PLACEHOLDER-'

export function extractHtmlTablesToMarkdown(
  contentHtml: string,
  service: TurndownService,
): { html: string; tables: string[] } {
  const $ = load(contentHtml, { fragment: true })
  const tables: string[] = []

  while (true) {
    const leaves = $('table')
      .toArray()
      .filter((element) => $(element).find('table').length === 0)
    if (!leaves.length) break

    for (const element of leaves) {
      const markdown = htmlTableToMarkdown($, $(element), service)
      if (!markdown) {
        $(element).remove()
        continue
      }
      const index = tables.length
      tables.push(markdown)
      $(element).replaceWith(`<p>${placeholderToken(index)}</p>`)
    }
  }

  return { html: $.html(), tables }
}

export function restoreTablePlaceholders(markdown: string, tables: string[]): string {
  let output = markdown
  for (let index = tables.length - 1; index >= 0; index -= 1) {
    output = output.replace(placeholderPattern(index), `\n${tables[index] ?? ''}\n`)
  }
  return output
}

function htmlTableToMarkdown(
  $: Query,
  $table: Selection,
  service: TurndownService,
): string {
  const rowEls = directTableRows($table)
    .toArray()
    .map((tr) => $(tr).children('td, th').toArray())
    .filter((cells) => cells.length)
  if (!rowEls.length) return ''

  const columns = Math.max(...rowEls.map((cells) => cells.length))
  const isDataTable = columns >= 2 && rowEls.length >= 2
  const rows = rowEls.map((cells) =>
    cells.map((cell) =>
      isDataTable ? tableCellToMarkdown(service, $(cell).html()) : tableBlocksToMarkdown(service, $(cell).html()),
    ),
  )
  if (rows.every((row) => row.every((cell) => !cell))) return ''
  if (!isDataTable) {
    return rows
      .map((row) => row.filter(Boolean).join(columns >= 2 ? ' ' : '\n\n'))
      .filter(Boolean)
      .join('\n\n')
  }

  const pad = (row: string[]): string[] => [...row, ...Array<string>(Math.max(0, columns - row.length)).fill('')]
  const renderRow = (cells: string[]): string => `| ${cells.join(' | ')} |`
  const separator = Array<string>(columns).fill('---')
  return [
    renderRow(pad(rows[0] ?? [])),
    renderRow(separator),
    ...rows.slice(1).map((row) => renderRow(pad(row))),
  ].join('\n')
}

function directTableRows($table: Selection): Selection {
  return $table.children('thead, tbody, tfoot').children('tr').add($table.children('tr'))
}

function tableCellToMarkdown(service: TurndownService, html: string | null): string {
  return service
    .turndown(html ?? '')
    .replace(/\\?\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim()
}

function tableBlocksToMarkdown(service: TurndownService, html: string | null): string {
  return service
    .turndown(html ?? '')
    .replace(/\\?\|/g, '\\|')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

function placeholderToken(index: number): string {
  return `${PLACEHOLDER_PREFIX}${index}`
}

function placeholderPattern(index: number): RegExp {
  return new RegExp(`${PLACEHOLDER_PREFIX}${index}(?!\\d)`, 'g')
}
