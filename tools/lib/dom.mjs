// A browser's DOMParser in Node. linkedom gives the DOM; parse5 reads the HTML
// first, so that broken markup becomes the tree a browser makes of it.
import { DOMParser as LinkedomParser, Element, parseHTML } from 'linkedom'
import { parse, serialize } from 'parse5'

// linkedom says '' for a class that isn't there; a browser says null.
const { getAttribute } = Element.prototype
Element.prototype.getAttribute = function (name) {
  return this.hasAttribute(name) ? getAttribute.call(this, name) : null
}

export class DOMParser {
  parseFromString(html, type = 'text/html') {
    const source = type === 'text/html' ? serialize(parse(String(html), { scriptingEnabled: false })) : String(html)
    const document = new LinkedomParser().parseFromString(source, type)
    // linkedom starts a new text node at each `&nbsp;`; a browser has one.
    joinText(document)
    return document
  }
}

function joinText(node) {
  if (node.localName === 'template') node = node.content
  for (const child of Array.from(node.childNodes)) {
    const before = child.previousSibling
    if (child.nodeType === 3 && before?.nodeType === 3) {
      before.data += child.data
      child.remove()
    } else joinText(child)
  }
}

/** The globals of an empty page that scripts expect. */
export function emptyPage() {
  const { window, document } = parseHTML('<!doctype html><html><head></head><body></body></html>')
  const { Node, Element, HTMLElement, NodeFilter } = window
  return { document, Node, Element, HTMLElement, NodeFilter, getComputedStyle: () => ({}) }
}
