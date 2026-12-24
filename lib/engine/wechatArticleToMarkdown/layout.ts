import type { Query, Selection } from '../../dom.ts'

const BLOCK_CHILD_SELECTOR = 'p, table, ul, ol, blockquote, h1, h2, h3, h4, h5, h6, pre'
const HEADING_MARK_RE = /^(?:[一二三四五六七八九十百千]+[、．.]|\d+[.、])/
const FONT_WEIGHT_HEADING_RE = /font-weight\s*:\s*(?:bold|[7-9]00)/i
const FONT_SIZE_RE = /font-size\s*:\s*(\d+(?:\.\d+)?)/i

export function flattenWechatEditorLayout($: Query, content: Selection): void {
  unwrapEditorSections($, content)
  unwrapLeafSpans($, content)
  unwrapLayoutTables($, content)
  pruneEmptyEditorNodes($, content)
}

function unwrapEditorSections($: Query, content: Selection): void {
  for (const element of content.find('section').toArray().reverse()) {
    const node = $(element)
    if (node.find(BLOCK_CHILD_SELECTOR).length) {
      node.replaceWith(node.contents())
      continue
    }
    const inner = (node.html() ?? '').trim()
    if (!inner) {
      node.remove()
      continue
    }
    node.replaceWith(`<p>${inner}</p>`)
  }
}

function unwrapLeafSpans($: Query, content: Selection): void {
  for (const element of content.find('span').toArray().reverse()) {
    const node = $(element)
    if (node.attr('leaf') === undefined) continue
    node.replaceWith(node.contents())
  }
}

function unwrapLayoutTables($: Query, content: Selection): void {
  while (true) {
    const leaves = content
      .find('table')
      .toArray()
      .filter((element) => $(element).find('table').length === 0)
    let changed = false
    for (const element of leaves) {
      const table = $(element)
      if (isTabularDataTable($, table)) continue
      const replacement = layoutTableReplacement($, table)
      if (replacement) table.replaceWith(replacement)
      else table.remove()
      changed = true
    }
    if (!changed) break
  }
}

function isTabularDataTable($: Query, table: Selection): boolean {
  const rows = collectDirectRows($, table)
  const columns = Math.max(0, ...rows.map((row) => row.length))
  return columns >= 2 && rows.length >= 2
}

function layoutTableReplacement($: Query, table: Selection): string {
  const rows = collectDirectRows($, table)
  if (!rows.length) return ''

  if (rows.length === 1 && rows[0]?.length === 1) {
    const cell = rows[0][0]
    if (!cell) return ''
    const text = normalizeLayoutText(cell.text())
    if (looksLikeHeading(table, cell, text)) return `<h2>${escapeHtmlText(text)}</h2>`
    const inner = (cell.html() ?? '').trim()
    if (isCalloutCell(table, cell)) return `<blockquote>${inner}</blockquote>`
    return inner
  }

  if (rows.length === 1 && (rows[0]?.length ?? 0) >= 2) {
    const parts = (rows[0] ?? []).map((cell) => collapseCellToInlineHtml(cell)).filter(Boolean)
    return parts.length ? `<p>${parts.join(' ')}</p>` : ''
  }

  return rows.map((cells) => cells.map((cell) => (cell.html() ?? '').trim()).join('')).join('')
}

function looksLikeHeading(table: Selection, cell: Selection, text: string): boolean {
  if (!text || text.length > 48 || cell.find('img').length) return false
  if (HEADING_MARK_RE.test(text)) return true
  const style = combinedStyle(table, cell)
  if (FONT_WEIGHT_HEADING_RE.test(style)) return true
  const fontSize = Number(style.match(FONT_SIZE_RE)?.[1])
  return Number.isFinite(fontSize) && fontSize >= 16
}

function isCalloutCell(table: Selection, cell: Selection): boolean {
  return /border-left/i.test(combinedStyle(table, cell))
}

function combinedStyle(table: Selection, cell: Selection): string {
  return `${table.attr('style') ?? ''} ${cell.attr('style') ?? ''}`
}

function collapseCellToInlineHtml(cell: Selection): string {
  const children = cell.children()
  if (children.length === 1) {
    const tag = children.tagName()
    if (tag === 'p' || tag === 'section' || tag === 'div') return (children.html() ?? '').trim()
  }
  return (cell.html() ?? '').trim()
}

function collectDirectRows($: Query, table: Selection): Selection[][] {
  const rows: Selection[][] = []
  directTableRows(table).each((_, tr) => {
    const cells = $(tr)
      .children('td, th')
      .toArray()
      .map((cell) => $(cell))
    if (cells.length) rows.push(cells)
  })
  return rows
}

function directTableRows(table: Selection): Selection {
  return table.children('thead, tbody, tfoot').children('tr').add(table.children('tr'))
}

function pruneEmptyEditorNodes($: Query, content: Selection): void {
  for (const element of content.find('p, span, div').toArray().reverse()) {
    const node = $(element)
    if (node.find('img, video, audio, iframe, a').length) continue
    const text = normalizeLayoutText(node.text())
    const html = (node.html() ?? '').replace(/<br\s*\/?>/gi, '').trim()
    if (!text && !html) node.remove()
  }
}

function normalizeLayoutText(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
