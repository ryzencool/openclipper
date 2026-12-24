// A site's offline tests: `sites/<id>/tests/<case>/case.json` lists the link
// and what the network answers; `expected.md` is the note that comes of it.
//
//   { "url": "https://…",
//     "language": "en",                                  optional, zh-CN
//     "fetch":  { "https://…": "page.html",              a file beside case.json
//                 "POST https://…": { "file": "a.json", "status": 200,
//                   "headers": {}, "cookies": [], "url": "where it ended up" },
//                 "https://…": null },                   the network fails
//     "render": { "https://…": "drawn.html" } }          what a web view draws
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { noteText } from './note.mjs'
import { plugin } from './plugin.mjs'
import { runtime } from './runtime.mjs'

export function caseNames(site) {
  const dir = join(site.dir, 'tests')
  return existsSync(dir) ? readdirSync(dir).filter((name) => existsSync(join(dir, name, 'case.json'))).sort() : []
}

/** Runs every case of a site: what it gave, what was expected, and what was asked for but not listed. */
export async function runCases(site) {
  const files = await plugin([site])
  const results = []
  for (const name of caseNames(site)) {
    const dir = join(site.dir, 'tests', name)
    const given = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8'))
    const { network, unlisted, unused } = recorded(dir, given)
    const clip = await runtime(files, network).clip(given.url, { language: given.language })
    const expected = join(dir, 'expected.md')
    results.push({ name, expected, clip, actual: noteText(clip), wanted: existsSync(expected) ? readFileSync(expected, 'utf8') : null, unlisted, unused: unused() })
  }
  return results
}

export function save({ expected, actual }) {
  writeFileSync(expected, actual)
}

/** The network as a case lists it; nothing else is reachable. */
function recorded(dir, given) {
  const unlisted = []
  const asked = new Set()
  const answer = (table, key) => {
    if (!table || !(key in table)) {
      unlisted.push(key)
      return null
    }
    asked.add(key)
    return typeof table[key] === 'string' ? { file: table[key] } : table[key]
  }
  const read = (file) => (file ? readFileSync(join(dir, file), 'utf8') : '')
  const network = {
    async fetch(url, { method = 'GET' } = {}) {
      const found = answer(given.fetch, method === 'GET' ? url : `${method} ${url}`)
      if (!found) throw new TypeError('Load failed')
      const { file, status = 200, headers = {}, cookies = [], url: at = url } = found
      const response = new Response([204, 304].includes(status) ? null : read(file), { status, headers })
      for (const cookie of cookies) response.headers.append('set-cookie', cookie)
      return Object.defineProperty(response, 'url', { value: at })
    },
    async render(url) {
      const found = answer(given.render, url)
      return found ? { html: read(found.file), url: found.url ?? url } : null
    },
  }
  const unused = () => [...Object.keys(given.fetch ?? {}), ...Object.keys(given.render ?? {})].filter((key) => !asked.has(key))
  return { network, unlisted, unused }
}
