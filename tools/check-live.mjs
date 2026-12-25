// npm run check-live [-- <site>…] [--state <file>]
// Reads each site's real links and says which can no longer be read, or have a
// video that can no longer be had.
//
// A link gets three tries, the last ones with a plainer browser, a while apart.
// `--state` remembers the runs before: a site counts as broken once it fails
// two runs in a row after it could be read, so a bad hour, or a site that never
// lets this machine in, raises no alarm. Without it, any failure counts.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { onMedia } from '../lib/links.ts'
import { live, mediaFailure } from './lib/live.mjs'
import { loadSite, reads, siteIds } from './lib/sites.mjs'

const { positionals, values } = parseArgs({ allowPositionals: true, options: { state: { type: 'string' } } })
const TRIES = [{ plain: false, after: 0 }, { plain: true, after: 5_000 }, { plain: true, after: 30_000 }]

const NONE = 'video: none'

const sites = (positionals.length ? positionals : siteIds()).map(loadSite)
const before = values.state && existsSync(values.state) ? JSON.parse(readFileSync(values.state, 'utf8')) : {}
const state = { ...before }
const rows = []

// One after another: a site is asked once a day, by one visitor.
for (const site of sites) {
  if (!site.links.length) {
    rows.push({ site, result: 'no link' })
    continue
  }
  const failures = []
  const without = []
  for (const link of site.links) {
    const why = await failure(site, link)
    // A post of words and pictures.
    if (why === NONE) without.push(link)
    else if (why) failures.push(`${why}: ${link}`)
  }
  const filmed = site.links.filter((link) => site.media && onMedia(site.media.links, link))
  if (filmed.length && without.length === filmed.length) failures.push(`${NONE}: ${without.join(' ')}`)
  const last = before[site.id] ?? { read: null, failed: 0 }
  state[site.id] = failures.length ? { ...last, failed: last.failed + 1 } : { read: new Date().toISOString().slice(0, 10), failed: 0 }
  const broken = failures.length > 0 && (!values.state || (last.read !== null && last.failed >= 1))
  rows.push({ site, broken, result: failures.length ? (broken ? 'BROKEN' : 'failed') : 'read', failures, read: state[site.id].read })
  console.log(`${rows.at(-1).result.padEnd(7)} ${site.id}${failures.map((one) => `\n          ${one}`).join('')}`)
}

if (values.state) {
  mkdirSync(dirname(values.state), { recursive: true })
  writeFileSync(values.state, `${JSON.stringify(state, null, 2)}\n`)
}
report()
process.exitCode = rows.some((row) => row.broken) ? 1 : 0

/** Why `link` can't be read; '' when it can. */
async function failure(site, link) {
  let why = ''
  for (const { plain, after } of TRIES) {
    await new Promise((resolve) => setTimeout(resolve, after))
    const reader = await live([site], { plain })
    try {
      // Some links, and some sites, are only taken for their video.
      const clip = (site.rules || site.script) && reads(site, new URL(link)) ? await reader.clip(link) : { title: link }
      const read = clip && !clip.reason && clip.title
      why = read ? await mediaFailure(site, link, reader.network) : clip ? (clip.reason ?? 'no title') : 'not taken by this site'
      if (!why || why === NONE) return why
      // Taken down: the link has to be replaced, trying again won't help.
      if (why === 'gone') return why
    } catch (error) {
      why = error.message
    } finally {
      await reader.close()
    }
  }
  return why
}

function report() {
  const count = (result) => rows.filter((row) => row.result === result).length
  const total = `${count('read')} read, ${count('BROKEN')} broken, ${count('failed')} failed, ${count('no link')} without a link`
  console.log(total)
  if (!process.env.GITHUB_STEP_SUMMARY) return
  const table = rows
    .filter((row) => row.result !== 'read')
    .map(({ site, result, failures = [], read }) => `| ${site.id} | ${result} | ${read ?? ''} | ${failures.join('<br>')} |`)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Live check\n\n${total}\n\n| Site | Result | Last read | Why |\n|---|---|---|---|\n${table.join('\n')}\n`)
}
