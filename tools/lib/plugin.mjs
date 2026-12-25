// Site folders → the atomd plugin: its manifest, which says what links each
// site reads, one script with every site that isn't read by rules, and the
// plugin's own code (`app/`), which saves videos.
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { build } from 'esbuild'
import { source } from '../../lib/links.ts'
import { ROOT } from './sites.mjs'

export const ID = 'openclipper'
const SCRIPT = `web-clip/${ID}.js`

/** The version of `atomdSites` the script is written for, and the plugin API that has it. */
const RUNTIME = 2
const API = '2.6'

export const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

/** What the plugin's own code may do. */
const GRANTS = {
  fs: { read: ['${dataDir}'], write: ['${dataDir}'] },
  host: [
    'atomd.commands.run', 'atomd.data.cancelDownload', 'atomd.data.download', 'atomd.dialog.confirm', 'atomd.media.write', 'atomd.statusBar.set',
    'atomd.toast.show', 'atomd.vault.attach', 'atomd.vault.edit', 'atomd.vault.read',
    'atomd.voice.listModels', 'atomd.voice.transcribe', 'atomd.web.render',
  ],
  // A site keeps its videos on servers under any number of names.
  network: { hosts: ['*'] },
}

/** atomd takes no package whose build is lower than one it had. */
export function buildOf(version) {
  const [major, minor, patch] = version.split('.').map(Number)
  return major * 1_000_000 + minor * 1000 + patch
}

/** The plugin's files by name. @returns {Promise<Map<string, string>>} */
export async function plugin(sites, { minify = true } = {}) {
  const scripted = sites.filter((site) => site.script)
  const filmed = sites.filter((site) => site.media)
  const files = new Map()
  files.set('manifest.json', lines(manifestOf(sites)))
  files.set('nsh.json', lines({ name: 'OpenClipper', id: `dev.atomd.plugin.${ID}`, version: VERSION, build: buildOf(VERSION), entry: 'App.tsx', capabilities: filmed.length ? GRANTS : { host: [] } }))
  if (scripted.length) files.set(SCRIPT, await bundle(scripted, minify))
  files.set('icon.svg', readFileSync(join(ROOT, 'icon.svg'), 'utf8'))
  // The licenses go where the code goes.
  files.set('LICENSES.txt', ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((name) => readFileSync(join(ROOT, name), 'utf8')).join('\n'))
  // Importing the files puts them in the signed package.
  const imports = [...files.keys()].filter((name) => name !== 'nsh.json').map((name) => `import "./${name}?url";\n`).join('')
  files.set('App.tsx', imports + (filmed.length ? await app(filmed) : ''))
  return files
}

function manifestOf(sites) {
  const scripted = sites.some((site) => site.script)
  const media = sites.flatMap((site) => site.media?.links ?? [])
  return {
    id: ID,
    name: 'OpenClipper',
    description: {
      en: 'Clips WeChat, Bilibili, Xiaohongshu, Zhihu, X and other sites on your phone, and saves videos from Bilibili, Weibo, X and more, their sound, or what is said in them, written down by the speech service you set up.',
      'zh-CN': '在手机上剪藏微信公众号、哔哩哔哩、小红书、知乎、X 等网站，也能保存哔哩哔哩、微博、X 等网站的视频和声音，或者用你设置的语音服务转成文字。',
      'zh-TW': '在手機上剪藏微信公眾號、嗶哩嗶哩、小紅書、知乎、X 等網站，也能儲存嗶哩嗶哩、微博、X 等網站的影片和聲音，或者用你設定的語音服務轉成文字。',
    },
    version: VERSION,
    author: 'atomd',
    repo: 'ryzencool/openclipper',
    icon: 'icon.svg',
    api: 2,
    minApi: API,
    // Pages are clipped on phones; videos are saved on computers too.
    ...(media.length ? {} : { platforms: ['mobile'] }),
    contributes: {
      ...(media.length ? commandsFor(media) : {}),
      webClip: {
        ...(scripted ? { script: SCRIPT } : {}),
        // The others only have videos; their pages are read as any page.
        sites: sites.filter(({ rules, script }) => rules || script).map(({ id, name, hosts, patterns, rules }) => ({ id, name, hosts, ...(patterns.length ? { patterns } : {}), ...(rules ? { rules } : {}) })),
      },
    },
  }
}

/** The commands on a link with a video. */
function commandsFor(media) {
  const when = `menu == 'link' && linkUrl =~ '${source(media)}'`
  const commands = [
    { id: 'save-video', title: { en: 'Save video', 'zh-CN': '保存视频', 'zh-TW': '儲存影片' }, when },
    { id: 'save-audio', title: { en: 'Save audio', 'zh-CN': '只存声音', 'zh-TW': '只存聲音' }, when },
    { id: 'save-text', title: { en: 'Save text', 'zh-CN': '转成文字', 'zh-TW': '轉成文字' }, when },
  ]
  return { commands, menus: { link: [{ command: 'save-video', icon: 'video' }, { command: 'save-audio', icon: 'music' }, { command: 'save-text', icon: 'file-text' }] } }
}

/** The plugin's own code, with the sites that find videos. */
async function app(sites) {
  const result = await build({
    stdin: {
      contents: `import { start } from './app/main.ts'
${sites.map(({ media }, i) => `import media${i} from ${from(media.script)}\n`).join('')}
start([${sites.map(({ media }, i) => `{ ...media${i}, media: ${JSON.stringify(media.links)} }`).join(', ')}])`,
      resolveDir: ROOT,
      sourcefile: 'app.entry.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    external: ['nsh', 'fs/promises'],
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'silent',
  })
  return result.outputFiles[0].text
}

function from(file) {
  return JSON.stringify(`./${relative(ROOT, file).replaceAll('\\', '/')}`)
}

/** The script as the app runs it: every site registers itself. */
async function bundle(sites, minify) {
  const result = await build({
    stdin: {
      contents: `${sites.map((site, i) => `import site${i} from ${from(site.script)}\n`).join('')}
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
