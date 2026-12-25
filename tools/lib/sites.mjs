// The site folders: what each declares, checked.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { onMedia } from '../../lib/links.ts'
import { isSelector as isCss } from './selectors.mjs'

export const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const SITES = join(ROOT, 'sites')
export const LANGUAGES = ['en', 'zh-CN', 'zh-TW']

/** @typedef {{ id: string, dir: string, script: string | null, name: Record<string, string>, hosts: string[], patterns: string[], links: string[], rules: object | null, media: { script: string, links: string[] } | null }} SiteFolder */

export function siteIds() {
  return readdirSync(SITES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

/** One site's folder; throws with every problem it has. @returns {SiteFolder} */
export function loadSite(id) {
  const { site, problems } = checkSite(id)
  if (problems.length) throw new Error(problems.map((problem) => `sites/${id}: ${problem}`).join('\n'))
  return site
}

export function loadSites() {
  return siteIds().map(loadSite)
}

export function checkSite(id) {
  const dir = join(SITES, id)
  const problems = []
  let json = {}
  try {
    json = JSON.parse(readFileSync(join(dir, 'site.json'), 'utf8'))
  } catch (error) {
    problems.push(`site.json: ${error.message}`)
  }
  const script = existsSync(join(dir, 'site.ts')) ? join(dir, 'site.ts') : null
  problems.push(...checkDeclaration(id, json), ...checkFiles(dir, json, script))
  const { name, hosts = [], patterns = [], links = [], rules = null } = json
  const media = json.media ? { script: join(dir, 'media.ts'), links: json.media } : null
  return { problems, site: { id, dir, script, name, hosts, patterns, links, rules, media } }
}

function checkFiles(dir, json, script) {
  const problems = []
  if (json.rules && script) problems.push('has both `rules` in site.json and a site.ts')
  if (!json.rules && !script && !json.media) problems.push('needs `rules` in site.json, a site.ts or a media.ts')
  if (Boolean(json.media) !== existsSync(join(dir, 'media.ts'))) problems.push('`media` in site.json and a media.ts go together')
  const tests = join(dir, 'tests')
  const cases = existsSync(tests) ? readdirSync(tests).filter((name) => existsSync(join(tests, name, 'case.json'))) : []
  if (!cases.length && (json.rules || script)) problems.push('has no offline test (tests/<name>/case.json)')
  for (const name of cases) if (!existsSync(join(tests, name, 'expected.md'))) problems.push(`tests/${name} has no expected.md (npm run snapshot)`)
  for (const file of readdirSync(dir)) {
    if (!['site.json', 'site.ts', 'tests'].includes(file) && !(file.endsWith('.ts') && statSync(join(dir, file)).isFile())) problems.push(`holds an unknown file \`${file}\``)
  }
  return problems
}

// ---- The declaration, as the app checks it -------------------------------------

const KEYS = ['name', 'hosts', 'patterns', 'links', 'rules', 'media']

export function checkDeclaration(id, json) {
  const problems = []
  const need = (ok, problem) => ok || problems.push(problem)
  need(/^[a-z0-9]+([-_][a-z0-9]+)*$/.test(id) && id.length <= 28, 'the folder name must be lowercase letters, digits, - and _ (at most 28)')
  for (const key of Object.keys(json)) need(KEYS.includes(key), `site.json: unknown field \`${key}\``)
  for (const language of LANGUAGES) need(typeof json.name?.[language] === 'string' && json.name[language].trim(), `site.json: \`name\` needs ${language}`)
  need(Array.isArray(json.hosts) && json.hosts.length > 0, 'site.json: `hosts` needs at least one host')
  for (const host of listOf(json.hosts)) need(isHost(host), `site.json: \`${host}\` is not a lowercase host name`)
  need(new Set(listOf(json.hosts)).size === listOf(json.hosts).length, 'site.json: `hosts` repeats a host')
  for (const pattern of listOf(json.patterns)) {
    const why = whyNotPattern(pattern)
    need(!why, `site.json: pattern \`${pattern}\` ${why}`)
  }
  need(Array.isArray(json.links) && json.links.length <= 2, 'site.json: `links` must be a list of at most two real links')
  for (const link of listOf(json.links)) need(isLinkOf(link, json), `site.json: \`${link}\` is not a link this site reads`)
  need(json.media === undefined || (Array.isArray(json.media) && json.media.length > 0), 'site.json: `media` needs at least one kind of link')
  for (const pattern of listOf(json.media)) {
    const [, host, path] = /^([^/]+)(\/.*)$/.exec(pattern) ?? []
    need(isHost(host) && listOf(json.hosts).some((one) => host === one || host.endsWith(`.${one}`)), `site.json: media \`${pattern}\` must start with one of the site's hosts`)
    need(!path || (!whyNotPattern(path) && !/['?]/.test(path)), `site.json: media \`${pattern}\` has no path like /video/*`)
  }
  if (json.rules !== undefined) problems.push(...checkRules(json.rules).map((problem) => `site.json: rules: ${problem}`))
  return problems
}

function listOf(value) {
  return Array.isArray(value) ? value : []
}

function isHost(host) {
  return typeof host === 'string' && host.length <= 253 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)
}

function isLinkOf(link, json) {
  if (!URL.canParse(link) || new URL(link).protocol !== 'https:') return false
  return reads({ hosts: listOf(json.hosts), patterns: listOf(json.patterns) }, new URL(link)) || onMedia(listOf(json.media), link)
}

function whyNotPattern(pattern) {
  if (typeof pattern !== 'string' || !pattern.startsWith('/')) return 'must start with / (hosts go in `hosts`)'
  if (Buffer.byteLength(pattern) > 256) return 'is over 256 bytes'
  if (/[\s\p{Cc}#]/u.test(pattern)) return 'holds a space or a #'
  if (pattern.includes('**')) return 'holds ** (one * is any characters, / too)'
  const [, ...queries] = pattern.split('?')
  if (queries.length > 1 || (queries.length && !queries[0].split('&').every((pair) => /^[^=*]+=.+$/.test(pair)))) return 'must have a query of name=value'
  return ''
}

const SELECTORS = ['content', 'title', 'author', 'published', 'description', 'tags', 'waitFor']
const RULES = [...SELECTORS, 'site', 'remove', 'lazyImage', 'userAgent', 'render']

function checkRules(rules) {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return ['must be an object']
  const problems = []
  const need = (ok, problem) => ok || problems.push(problem)
  for (const key of Object.keys(rules)) need(RULES.includes(key), `unknown field \`${key}\``)
  for (const key of SELECTORS) {
    if (rules[key] === undefined && key !== 'content') continue
    const given = [rules[key]].flat()
    need(rules[key] !== undefined && given.length >= 1 && given.length <= 16, `\`${key}\` needs 1 to 16 selectors`)
    for (const one of given) need(isSelector(String(one ?? '').replace(/@[\w:-]+$/, '')), `\`${key}\`: \`${one}\` is not a selector`)
  }
  const remove = rules.remove ?? []
  need(Array.isArray(remove) && remove.length <= 64, '`remove` must be a list of at most 64 selectors')
  for (const one of listOf(remove)) need(isSelector(one), `\`remove\`: \`${one}\` is not a selector`)
  need(rules.site === undefined || typeof rules.site === 'string', '`site` must be the platform\'s name')
  need(rules.lazyImage === undefined || /^[\w-]{1,64}$/.test(rules.lazyImage), '`lazyImage` must be an attribute\'s name')
  need(rules.userAgent === undefined || ['desktop', 'mobile'].includes(rules.userAgent), '`userAgent` must be "desktop" or "mobile"')
  need(rules.render === undefined || typeof rules.render === 'boolean', '`render` must be true or false')
  return problems
}

function isSelector(value) {
  return typeof value === 'string' && value.length <= 512 && isCss(value)
}

// ---- Which links a declaration takes -------------------------------------------

/** Whether `hosts` and `patterns` give `url` to this site. */
export function reads({ hosts, patterns }, url) {
  const host = url.hostname.toLowerCase()
  if (!hosts.some((one) => host === one || host.endsWith(`.${one}`))) return false
  return !patterns.length || patterns.some((pattern) => onPattern(pattern, url))
}

function onPattern(pattern, url) {
  const [path, query] = pattern.split('?')
  let given = url.pathname
  try {
    given = decodeURIComponent(given)
  } catch {
    // Not a valid encoding: compared as it is.
  }
  const bare = (value) => value.replace(/\/+$/, '')
  if (!like(bare(path)).test(bare(given))) return false
  return (query?.split('&') ?? []).every((pair) => {
    const [, name, value] = /^([^=]+)=(.*)$/.exec(pair)
    return url.searchParams.getAll(name).some((one) => like(value).test(one))
  })
}

/** `*` stands for one character or more, `/` included. */
function like(pattern) {
  return new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.+')}$`, 's')
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
