// npm run snapshot -- <site> [case]
// Writes what a site's offline tests give now to their expected.md. Read the
// result before keeping it: it is what the tests hold the site to from then on.
import { relative } from 'node:path'
import { runCases, save } from './lib/cases.mjs'
import { ROOT, checkSite, siteIds } from './lib/sites.mjs'

const [id, only] = process.argv.slice(2)
if (!siteIds().includes(id)) {
  console.error('npm run snapshot -- <site> [case]')
  process.exit(2)
}

for (const result of await runCases(checkSite(id).site)) {
  if (only && result.name !== only) continue
  for (const key of result.unlisted) console.error(`${result.name}: asked for ${key}, which case.json doesn't list`)
  for (const key of result.unused) console.error(`${result.name}: never asked for ${key}`)
  if (result.clip?.error) console.error(result.clip.error)
  if (result.unlisted.length || result.clip?.error) process.exitCode = 1
  save(result)
  console.log(`${result.actual === result.wanted ? 'same   ' : 'written'} ${relative(ROOT, result.expected)}`)
  if (result.actual !== result.wanted) console.log(result.actual)
}
