// npm run try -- <url> [site]
// Reads a real link as the app would and prints the note.
//   --language en   the app's language (zh-CN)
//   --dump-dom      draws pages without DevTools, for sites that turn it away
import { parseArgs } from 'node:util'
import { live } from './lib/live.mjs'
import { noteText } from './lib/note.mjs'
import { checkSite, siteIds } from './lib/sites.mjs'

const { positionals, values } = parseArgs({ allowPositionals: true, options: { language: { type: 'string', default: 'zh-CN' }, 'dump-dom': { type: 'boolean' } } })
const [url, only] = positionals
if (!url || !URL.canParse(url)) {
  console.error('npm run try -- <url> [site] [--language en] [--dump-dom]')
  process.exit(2)
}

// A site being written may lack its tests still: only what it declares counts.
const sites = siteIds().filter((id) => !only || id === only).map((id) => checkSite(id).site)
const reader = await live(sites, {
  plain: values['dump-dom'],
  onRequest: ({ kind, url, status, ms }) => console.error(`  ${kind} ${status} ${ms} ms  ${url.slice(0, 160)}`),
})
try {
  const started = Date.now()
  const clip = await reader.clip(url, { language: values.language })
  if (clip) console.error(`${clip.extractor}: ${Date.now() - started} ms`)
  if (clip?.error) console.error(clip.error)
  process.stdout.write(noteText(clip))
  if (!clip) console.error("No site here takes this link; the app's generic reader would.")
  process.exitCode = clip && !clip.reason ? 0 : 1
} finally {
  await reader.close()
}
