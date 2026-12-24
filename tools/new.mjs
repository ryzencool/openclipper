// npm run new -- <url> [--id <site>] [--script]
// Starts a site from one of its links: the page is saved to .cache/<site>/ to
// work from (it is someone's work, and stays out of the repository), and
// sites/<site>/ begins with a guess at its rules and a test.
//   --script   the site needs a script: starts site.ts instead of rules
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { runCases, save } from './lib/cases.mjs'
import { guess, patternOf, skeleton } from './lib/guess.mjs'
import { live } from './lib/live.mjs'
import { DESKTOP_UA, MOBILE_UA } from './lib/runtime.mjs'
import { LANGUAGES, ROOT, SITES, checkDeclaration, checkSite, reads, siteIds } from './lib/sites.mjs'

const { positionals, values } = parseArgs({ allowPositionals: true, options: { id: { type: 'string' }, script: { type: 'boolean' } } })
const [given] = positionals
if (!URL.canParse(given ?? '') || !/^https?:$/.test(new URL(given).protocol)) {
  console.error('npm run new -- <url> [--id <site>] [--script]')
  process.exit(2)
}
const url = new URL(given.replace(/^http:/i, 'https:'))
url.hash = ''

const taken = siteIds().map((id) => checkSite(id).site).find((site) => reads(site, url))
if (taken) stop(`sites/${taken.id} already reads this link. To see what it makes of it: npm run try -- "${url.href}"`)
const host = url.hostname.toLowerCase().replace(/^(www|m|mp|blog|news)\./, '')
const id = values.id ?? host.split('.').at(-2).replace(/[^a-z0-9]+/g, '-')
const dir = join(SITES, id)
if (existsSync(dir)) stop(`sites/${id} exists; name the new site with --id`)

// ---- The page, as a computer, a phone and a web view get it ----------------------

const cache = join(ROOT, '.cache', id)
mkdirSync(cache, { recursive: true })
const { network, close } = await live([])
const pages = []
try {
  await take('desktop.html', { userAgent: 'desktop' }, () => fetched(DESKTOP_UA))
  await take('mobile.html', { userAgent: 'mobile' }, () => fetched(MOBILE_UA))
  await take('drawn.html', { userAgent: 'mobile', render: true }, () => network.render(url.href, { userAgent: MOBILE_UA, waitFor: '', timeout: 15_000 }))
} finally {
  await close()
}

async function fetched(userAgent) {
  const response = await network.fetch(url.href, { headers: { 'User-Agent': userAgent, Accept: 'text/html,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6' } })
  return { html: await response.text(), url: response.url, status: response.status }
}

async function take(file, options, get) {
  const page = await get().catch((error) => ({ error: error.cause?.message ?? error.message }))
  if (page?.html) writeFileSync(join(cache, file), page.html)
  const found = page?.html && !(page.status >= 400) ? guess(page.html, page.url) : null
  console.log(`.cache/${id}/${file}: ${page?.error ?? (page ? [page.status, `${page.html.length} chars`, found ? `text in ${found.rules.content}, ${found.length} chars` : 'no text found'].filter(Boolean).join(', ') : 'nothing drawn')}`)
  if (found) pages.push({ options, found })
}

// ---- The folder ---------------------------------------------------------------------

// The least that has the text: a request before a web view, a computer before a phone.
const longest = Math.max(0, ...pages.map(({ found }) => found.length))
const best = pages.find(({ found }) => found.length >= longest * 0.8)
const extra = best ? { ...(best.options.render ? { render: true } : {}), ...(best.options.userAgent === 'mobile' ? { userAgent: 'mobile' } : {}) } : {}
const rules = { ...(best?.found.rules ?? { content: 'article' }), ...extra }
const name = best?.found.site || host
const json = {
  name: Object.fromEntries(LANGUAGES.map((language) => [language, name])),
  hosts: [host],
  patterns: [patternOf(url)],
  links: [url.origin + url.pathname],
  ...(values.script ? {} : { rules: { ...rules, site: name } }),
}
if (!reads(json, new URL(json.links[0]))) json.links = [url.href]
const problems = checkDeclaration(id, json)
if (problems.length) stop(problems.join('\n'))

const test = join(dir, 'tests', 'article')
mkdirSync(test, { recursive: true })
writeFileSync(join(dir, 'site.json'), `${JSON.stringify(json, null, 2)}\n`)
if (values.script) writeFileSync(join(dir, 'site.ts'), script(name))
const at = url.origin + patternOf(url).split('?')[0].replaceAll('*', '1') + (url.search ? url.search.replace(/=[^&]*/g, '=1') : '')
writeFileSync(join(test, 'case.json'), `${JSON.stringify({ url: at, [rules.render ? 'render' : 'fetch']: { [at]: 'page.html' } }, null, 2)}\n`)
writeFileSync(join(test, 'page.html'), skeleton(rules))
for (const result of await runCases(checkSite(id).site)) save(result)

console.log(`
sites/${id}/ is started. Next:
  1. Compare the rules in site.json with .cache/${id}/, and see what they make of the page:
       npm run try -- "${url.href}" ${id}
  2. Give the site its names, and patterns for every kind of link it reads.
  3. Give tests/article/page.html the structure the rules rely on, with made-up text, then:
       npm run snapshot -- ${id} && npm test
AGENTS.md has the details.`)

function script(title) {
  return `// ${title}: which part of the page or which API holds the text, and why rules don't do.
import type { Site } from '../../lib/site.ts'

export default {
  async read({ url, fetch, parse, markdown, meta, summary }) {
    const response = await fetch(url)
    if (response.status === 404) return { reason: 'gone' }
    const doc = parse(await response.text(), response.url)
    const body = markdown(doc.querySelector('${String(rules.content).replaceAll("'", "\\'")}'))
    if (!body) return null
    const page = meta(doc)
    return { ...page, site: '${title.replaceAll("'", "\\'")}', description: summary(body), markdown: body }
  },
} satisfies Site
`
}

function stop(why) {
  console.error(why)
  process.exit(1)
}
