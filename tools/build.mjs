// npm run build
// Writes the plugin to dist/, the folder a release signs.
//
// With --release (`npm version` runs it) also manifest.json and nsh.json here:
// the plugin registry reads the released ones from the repository.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { plugin } from './lib/plugin.mjs'
import { loadSites, ROOT } from './lib/sites.mjs'

const { values } = parseArgs({ options: { release: { type: 'boolean' } } })
const dir = join(ROOT, 'dist')
const files = await plugin(loadSites())
rmSync(dir, { recursive: true, force: true })
for (const [name, text] of files) {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
  console.log(`${String(Buffer.byteLength(text)).padStart(8)} B  ${String(gzipSync(text).length).padStart(7)} B gz  ${name}`)
}
if (values.release) for (const name of ['manifest.json', 'nsh.json']) writeFileSync(join(ROOT, name), files.get(name))
