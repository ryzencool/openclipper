import { parseHTML } from 'linkedom'

const { document } = parseHTML('<!doctype html><html><head></head><body></body></html>')

/** Whether `value` is a CSS selector a browser would take. */
export function isSelector(value) {
  if (!value.trim()) return false
  try {
    document.querySelectorAll(value)
    return true
  } catch {
    return false
  }
}
