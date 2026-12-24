// What a build gives the app, and what a site's declaration may say.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import vm from 'node:vm'
import { buildOf, plugin } from '../tools/lib/plugin.mjs'
import { checkDeclaration, loadSites, reads } from '../tools/lib/sites.mjs'

const sites = loadSites()
const files = await plugin(sites)
const manifest = JSON.parse(files.get('manifest.json'))
const clip = manifest.contributes.webClip

describe('the plugin', () => {
  it('declares each site as its folder does', () => {
    assert.deepEqual(clip.sites.map(({ id }) => id), sites.map(({ id }) => id))
    for (const [i, { id, name, hosts, patterns = [], rules = null }] of clip.sites.entries()) {
      const site = sites[i]
      assert.deepEqual({ id, name, hosts, patterns, rules }, { id: site.id, name: site.name, hosts: site.hosts, patterns: site.patterns, rules: site.rules })
    }
  })

  it('has a script that registers exactly the sites without rules', () => {
    const registered = []
    vm.runInNewContext(files.get(clip.script), { atomdSites: { version: 2, register: (one) => registered.push(one) } })
    assert.deepEqual(registered.map(({ id }) => id), clip.sites.filter(({ rules }) => !rules).map(({ id }) => id))
    for (const { read } of registered) assert.equal(typeof read, 'function')
  })

  it('has no script when every site is read by rules', async () => {
    const files = await plugin(sites.filter(({ rules }) => rules))
    assert.equal(JSON.parse(files.get('manifest.json')).contributes.webClip.script, undefined)
    assert.ok(![...files.keys()].some((name) => name.endsWith('.js')))
  })

  it('leaves an older app alone', () => {
    const script = files.get(clip.script)
    vm.runInNewContext(script, {})
    vm.runInNewContext(script, { atomdSites: { version: 1, register: () => assert.fail('registered') } })
  })

  it('is the same every time', async () => {
    assert.deepEqual([...(await plugin(sites))], [...files])
  })

  it('packages every file, under one version', () => {
    for (const name of files.keys()) if (!['nsh.json', 'App.tsx'].includes(name)) assert.ok(files.get('App.tsx').includes(`"./${name}?url"`), name)
    assert.equal(manifest.version, JSON.parse(files.get('nsh.json')).version)
    assert.ok(Buffer.byteLength(files.get(clip.script)) < 4 << 20, 'over what atomd takes')
  })
})

describe('a declaration', () => {
  const good = { name: { en: 'Example', 'zh-CN': '示例', 'zh-TW': '示例' }, hosts: ['example.com'], patterns: ['/posts/*'], links: ['https://www.example.com/posts/1'] }
  const problems = (change) => checkDeclaration('example', { ...good, ...change }).join('\n')

  it('passes', () => assert.equal(problems({}), ''))

  for (const [what, change, why] of [
    ['a name missing a language', { name: { en: 'Example' } }, /`name` needs zh-CN/],
    ['a host with a scheme', { hosts: ['https://example.com'], links: [] }, /not a lowercase host name/],
    ['a pattern without its /', { patterns: ['posts/*'], links: [] }, /must start with \//],
    ['a pattern with **', { patterns: ['/posts/**'], links: [] }, /holds \*\*/],
    ['a query without a value', { patterns: ['/post?id'], links: [] }, /name=value/],
    ['a link of another page', { links: ['https://example.com/about'] }, /not a link this site reads/],
    ['a field of its own', { cookies: 'a=b' }, /unknown field `cookies`/],
    ['rules without content', { rules: { title: 'h1' } }, /`content` needs 1 to 16 selectors/],
    ['a broken selector', { rules: { content: 'div[' } }, /is not a selector/],
    ['a rule that is not one', { rules: { content: 'article', body: 'article' } }, /unknown field `body`/],
  ]) it(`fails with ${what}`, () => assert.match(problems(change), why))
})

it('a newer version has a higher build', () => {
  const builds = ['0.9.12', '1.0.0', '1.0.1', '1.0.10', '1.2.0', '2.0.0'].map(buildOf)
  assert.deepEqual(builds, [...builds].sort((a, b) => a - b))
})

it('patterns take what the app takes', () => {
  const on = (pattern, url) => reads({ hosts: ['example.com'], patterns: [pattern] }, new URL(url, 'https://www.example.com'))
  assert.ok(on('/posts/*', '/posts/2026/a/'))
  assert.ok(!on('/posts/*', '/posts'))
  assert.ok(!on('/posts/*', '/users/1'))
  assert.ok(on('/*/status/*', '/alice/status/42'))
  assert.ok(!on('/*/status/*', '/status/42'))
  assert.ok(on('/文章/*.html', '/%E6%96%87%E7%AB%A0/1.html'))
  assert.ok(on('/item?id=*', '/item?from=app&id=8'))
  assert.ok(!on('/item?id=*', '/item?id='))
  assert.ok(!on('/posts/*', 'https://notexample.com/posts/1'))
})

it('no two sites take the same published link', () => {
  for (const site of sites) for (const link of site.links) assert.deepEqual(sites.filter((one) => reads(one, new URL(link))).map(({ id }) => id), [site.id])
})
