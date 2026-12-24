/**
 * A small jQuery-style layer over the browser's own DOM, for parsers that
 * rework a page before it becomes Markdown.
 *
 * Readers run in a phone's web view and in the desktop app, where a full HTML
 * parser is already there. This file only adds the chaining (`$('p').find(…)`),
 * so a reader doesn't have to carry a parser of several hundred KB.
 *
 * Parsing and serialising follow the HTML standard with scripting on, which
 * means `<noscript>` holds plain text and not elements. `test/dom.test.mjs`
 * checks the behaviour against cheerio.
 */

type Root = Document | DocumentFragment
type Input = Selection<Node> | Node | string | null | undefined

export interface Query {
  /** Elements for a selector, the elements of an HTML string, or a wrapped node. */
  (input: Input): Selection
  /** The whole tree as HTML, or the given nodes with their own tags. */
  html(nodes?: Selection): string
  /** The tree's own node: a document, or the fragment that holds the parsed pieces. */
  root(): Selection<Node>
}

/** Parses a page, or with `fragment` a piece of one that stays without `<html>` around it. */
export function load(html: string, { fragment = false }: { fragment?: boolean } = {}): Query {
  const document = new DOMParser().parseFromString(fragment ? '' : html, 'text/html')
  const root: Root = fragment ? parseFragment(html) : document
  if (!fragment) noscriptAsText(document)

  const query = ((input: Input) => {
    if (typeof input !== 'string') return wrap(input)
    if (/^\s*</.test(input)) return new Selection(Array.from(parseFragment(input).childNodes))
    return new Selection(Array.from(root.querySelectorAll(input)))
  }) as Query
  query.html = (nodes) => (nodes ? nodes.toArray().map(serialize).join('') : serializeChildren(root))
  query.root = () => new Selection<Node>([root])
  return query
}

/** Nodes in document order, with the operations parsers need. */
export class Selection<T extends Node = Element> {
  readonly #nodes: T[]

  constructor(nodes: T[]) {
    this.#nodes = nodes
  }

  get length(): number {
    return this.#nodes.length
  }

  get(index: number): T | undefined {
    return this.#nodes.at(index)
  }

  toArray(): T[] {
    return [...this.#nodes]
  }

  /** Calls `visit` for each node until it returns `false`. */
  each(visit: (index: number, node: T) => unknown): this {
    for (const [index, node] of this.toArray().entries()) if (visit(index, node) === false) break
    return this
  }

  first(): Selection<T> {
    return new Selection(this.#nodes.slice(0, 1))
  }

  last(): Selection<T> {
    return new Selection(this.#nodes.slice(-1))
  }

  // ---- moving around -------------------------------------------------------

  find(selector: string): Selection {
    return this.#collect((node) => ('querySelectorAll' in node ? Array.from((node as unknown as ParentNode).querySelectorAll(selector)) : []))
  }

  children(selector?: string): Selection {
    return this.#collect((node) => Array.from(node.childNodes).filter(isElement), selector)
  }

  /** Child nodes, text included. */
  contents(): Selection<Node> {
    return new Selection(this.#nodes.flatMap((node) => Array.from(node.childNodes)))
  }

  parent(selector?: string): Selection {
    return this.#collect((node) => [node.parentNode], selector)
  }

  closest(selector: string): Selection {
    return this.#collect((node) => [(isElement(node) ? node : node.parentElement)?.closest(selector)])
  }

  next(selector?: string): Selection {
    return this.#collect((node) => [sibling(node, 'nextSibling')], selector)
  }

  nextAll(selector?: string): Selection {
    return this.#collect((node) => {
      const found: Element[] = []
      for (let next = sibling(node, 'nextSibling'); next; next = sibling(next, 'nextSibling')) found.push(next)
      return found
    }, selector)
  }

  prev(selector?: string): Selection {
    return this.#collect((node) => [sibling(node, 'previousSibling')], selector)
  }

  /** These nodes and those of `other`, in document order. */
  add(other: Selection): Selection {
    return this.#collect((node) => [node]).#merge(other)
  }

  // ---- questions -----------------------------------------------------------

  is(selector: string): boolean {
    return this.#nodes.some((node) => isElement(node) && node.matches(selector))
  }

  /** Position of the first node among its element siblings, -1 without one. */
  index(): number {
    const node = this.#nodes[0]
    return node?.parentNode ? Array.from(node.parentNode.childNodes).filter(isElement).indexOf(node as unknown as Element) : -1
  }

  /** Lower-case name of the first element, `''` when there is none. */
  tagName(): string {
    const node = this.#nodes[0]
    return node && isElement(node) ? node.localName : ''
  }

  // ---- reading and writing -------------------------------------------------

  text(): string
  text(value: string): this
  text(value?: string): string | this {
    if (value === undefined) return this.#nodes.map(textOf).join('')
    for (const node of this.#nodes) if (isElement(node)) node.textContent = value
    return this
  }

  /** Inner HTML of the first element, `null` when there is none. */
  html(): string | null
  html(value: string): this
  html(value?: string): string | null | this {
    if (value === undefined) return this.#nodes[0] ? serializeChildren(this.#nodes[0]) : null
    for (const node of this.#nodes) if (isElement(node)) node.replaceChildren(parseFragment(value))
    return this
  }

  /** One attribute of the first element (`undefined` when it isn't there), or all of them. */
  attr(): Record<string, string>
  attr(name: string): string | undefined
  attr(name: string, value: string): this
  attr(name?: string, value?: string): Record<string, string> | string | undefined | this {
    if (name !== undefined && value !== undefined) {
      for (const node of this.#nodes) if (isElement(node)) node.setAttribute(name, value)
      return this
    }
    const node = this.#nodes[0]
    const element = node && isElement(node) ? node : null
    if (name !== undefined) return element?.getAttribute(name) ?? undefined
    return Object.fromEntries(Array.from(element?.attributes ?? [], (attribute) => [attribute.name, attribute.value]))
  }

  removeAttr(name: string): this {
    for (const node of this.#nodes) if (isElement(node)) node.removeAttribute(name)
    return this
  }

  // ---- changing the tree ---------------------------------------------------

  append(content: Input): this {
    return this.#insert(content, (node, piece) => node.appendChild(piece))
  }

  before(content: Input): this {
    return this.#insert(content, (node, piece) => node.parentNode?.insertBefore(piece, node))
  }

  after(content: Input): this {
    return this.#insert(content, (node, piece) => node.parentNode?.insertBefore(piece, node.nextSibling))
  }

  /** Puts `content` where each node is; a node outside any tree stays as it is. */
  replaceWith(content: Input): this {
    return this.#insert(content, (node, piece) => node.parentNode?.replaceChild(piece, node))
  }

  /** Gives each element another name, keeping its attributes and children. */
  rename(tag: string): this {
    for (const node of this.#nodes) {
      if (!isElement(node)) continue
      const renamed = node.ownerDocument.createElement(tag)
      for (const { name, value } of Array.from(node.attributes)) renamed.setAttribute(name, value)
      renamed.append(...Array.from(node.childNodes))
      node.parentNode?.replaceChild(renamed, node)
    }
    return this
  }

  remove(): this {
    for (const node of this.#nodes) node.parentNode?.removeChild(node)
    return this
  }

  clone(): Selection<T> {
    return new Selection(this.#nodes.map((node) => node.cloneNode(true) as T))
  }

  // ---- inside --------------------------------------------------------------

  #collect(step: (node: T) => Iterable<Node | null | undefined>, selector?: string): Selection {
    const found = this.#nodes.flatMap((node) => Array.from(step(node)))
    const elements = found.filter((node): node is Element => Boolean(node) && isElement(node!))
    const matching = selector ? elements.filter((element) => element.matches(selector)) : elements
    return new Selection(this.#nodes.length > 1 ? ordered(matching) : matching)
  }

  #merge(other: Selection): Selection {
    return new Selection(ordered([...(this.#nodes as unknown as Element[]), ...other.toArray()]))
  }

  #insert(content: Input, place: (node: T, piece: Node) => void): this {
    this.#nodes.forEach((node, index) => {
      const pieces = typeof content === 'string' ? Array.from(parseFragment(content).childNodes) : wrap(content).toArray()
      const holder = node.ownerDocument!.createDocumentFragment()
      // Every target but the last gets a copy, as one node can only be in one place.
      for (const piece of pieces) holder.appendChild(index < this.#nodes.length - 1 ? piece.cloneNode(true) : piece)
      place(node, holder)
    })
    return this
  }
}

export function isElement(node: Node): node is Element {
  return node.nodeType === 1
}

export function isText(node: Node): node is Text {
  return node.nodeType === 3
}

function wrap(input: Exclude<Input, string>): Selection {
  if (!input) return new Selection<Element>([])
  return (input instanceof Selection ? input : new Selection([input])) as Selection
}

function sibling(node: Node, direction: 'nextSibling' | 'previousSibling'): Element | null {
  let next = node[direction]
  while (next && !isElement(next)) next = next[direction]
  return next
}

/** Without repeats, in document order. */
function ordered(elements: Element[]): Element[] {
  return Array.from(new Set(elements)).sort((a, b) => (a.compareDocumentPosition(b) & 2 ? 1 : -1))
}

/** Text of a node and everything in it, comments left out. */
function textOf(node: Node): string {
  if (isText(node)) return node.data
  return Array.from(node.childNodes, textOf).join('')
}

/** Parses pieces of a page the way `innerHTML` on a `<template>` does: a lone `<tr>` survives. */
function parseFragment(html: string): DocumentFragment {
  const inert = html.replace(/<\/?template\b[^>]*>/gi, '')
  const document = new DOMParser().parseFromString(`<!doctype html><template>${inert}</template>`, 'text/html')
  const { content } = document.querySelector('template')!
  noscriptAsText(content)
  return content
}

function noscriptAsText(root: Root): void {
  for (const element of Array.from(root.querySelectorAll('noscript'))) element.textContent = element.innerHTML
}

// ---- HTML out ----------------------------------------------------------------

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
const RAW_TEXT = new Set('style script xmp iframe noembed noframes plaintext noscript'.split(' '))

function serializeChildren(node: Node): string {
  return Array.from(node.childNodes, serialize).join('')
}

function serialize(node: Node): string {
  if (isText(node)) {
    const raw = node.parentNode && isElement(node.parentNode) && RAW_TEXT.has(node.parentNode.localName)
    return raw ? node.data : escapeText(node.data)
  }
  if (node.nodeType === 8) return `<!--${(node as Comment).data}-->`
  if (node.nodeType === 10) return `<!DOCTYPE ${(node as DocumentType).name}>`
  if (!isElement(node)) return serializeChildren(node)
  const name = node.localName
  const attributes = Array.from(node.attributes, (attribute) => ` ${attribute.name}="${escapeAttribute(attribute.value)}"`)
  const open = `<${name}${attributes.join('')}>`
  return VOID.has(name) ? open : `${open}${serializeChildren(node)}</${name}>`
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/"/g, '&quot;')
}
