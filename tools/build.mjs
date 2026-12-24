// npm run build
// Writes the plugin to dist/, a folder atomd builds, signs and installs.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { plugin } from './lib/plugin.mjs'
import { loadSites, ROOT } from './lib/sites.mjs'

const dir = join(ROOT, 'dist')
const files = await plugin(loadSites())
rmSync(dir, { recursive: true, force: true })
for (const [name, text] of files) {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
  console.log(`${String(Buffer.byteLength(text)).padStart(8)} B  ${String(gzipSync(text).length).padStart(7)} B gz  ${name}`)
}
