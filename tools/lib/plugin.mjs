// Site folders → the atomd plugin: its manifest, which says what links each
// site reads, and one script with every site that isn't read by rules.
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { build } from 'esbuild'
import { ROOT } from './sites.mjs'

export const ID = 'openclipper'
const SCRIPT = `web-clip/${ID}.js`

/** The version of `atomdSites` the script is written for, and the plugin API that has it. */
const RUNTIME = 2
const API = '2.6'

export const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

/** atomd takes no package whose build is lower than one it had. */
export function buildOf(version) {
  const [major, minor, patch] = version.split('.').map(Number)
  return major * 1_000_000 + minor * 1000 + patch
}

/** The plugin's files by name. @returns {Promise<Map<string, string>>} */
export async function plugin(sites, { minify = true } = {}) {
  const scripted = sites.filter((site) => site.script)
  const files = new Map()
  files.set('manifest.json', lines(manifestOf(sites)))
  files.set('nsh.json', lines({ name: 'OpenClipper', id: `dev.atomd.plugin.${ID}`, version: VERSION, build: buildOf(VERSION), entry: 'App.tsx', capabilities: { host: [] } }))
  if (scripted.length) files.set(SCRIPT, await bundle(scripted, minify))
  files.set('icon.svg', readFileSync(join(ROOT, 'icon.svg'), 'utf8'))
  // The licenses go where the code goes.
  files.set('LICENSES.txt', ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((name) => readFileSync(join(ROOT, name), 'utf8')).join('\n'))
  // It runs no code of its own: importing the files puts them in the signed package.
  files.set('App.tsx', [...files.keys()].filter((name) => name !== 'nsh.json').map((name) => `import "./${name}?url";\n`).join(''))
  return files
}

function manifestOf(sites) {
  const scripted = sites.some((site) => site.script)
  return {
    id: ID,
    name: 'OpenClipper',
    description: {
      en: 'Clips WeChat, Bilibili, Xiaohongshu, Zhihu, X and other sites on your phone.',
      'zh-CN': '在手机上剪藏微信公众号、哔哩哔哩、小红书、知乎、X 等网站。',
      'zh-TW': '在手機上剪藏微信公眾號、嗶哩嗶哩、小紅書、知乎、X 等網站。',
    },
    version: VERSION,
    author: 'atomd',
    repo: 'ryzencool/openclipper',
    icon: 'icon.svg',
    api: 2,
    minApi: API,
    platforms: ['mobile'],
    contributes: {
      webClip: {
        ...(scripted ? { script: SCRIPT } : {}),
        sites: sites.map(({ id, name, hosts, patterns, rules }) => ({ id, name, hosts, ...(patterns.length ? { patterns } : {}), ...(rules ? { rules } : {}) })),
      },
    },
  }
}

/** The script as the app runs it: every site registers itself. */
async function bundle(sites, minify) {
  const from = (site) => JSON.stringify(`./${relative(ROOT, site.script).replaceAll('\\', '/')}`)
  const result = await build({
    stdin: {
      contents: `${sites.map((site, i) => `import site${i} from ${from(site)}\n`).join('')}
const runtime = globalThis.atomdSites
if (runtime && runtime.version >= ${RUNTIME}) {
${sites.map((site, i) => `  runtime.register({ id: ${JSON.stringify(site.id)}, ...site${i} })\n`).join('')}}`,
      resolveDir: ROOT,
      sourcefile: 'sites.entry.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['safari16', 'chrome100'],
    charset: 'utf8',
    legalComments: 'none',
    minify,
    logLevel: 'silent',
  })
  return result.outputFiles[0].text
}

function lines(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}
