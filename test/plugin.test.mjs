// What a build gives the app, and what a site's declaration may say.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import vm from 'node:vm'
import { onMedia } from '../lib/links.ts'
import { buildOf, plugin } from '../tools/lib/plugin.mjs'
import { checkDeclaration, loadSites, reads } from '../tools/lib/sites.mjs'

const sites = loadSites()
const files = await plugin(sites)
const manifest = JSON.parse(files.get('manifest.json'))
const clip = manifest.contributes.webClip

describe('the plugin', () => {
  it('declares each site as its folder does', () => {
    // A site with only videos has its pages read as any page.
    const read = sites.filter(({ rules, script }) => rules || script)
    assert.deepEqual(clip.sites.map(({ id }) => id), read.map(({ id }) => id))
    for (const [i, { id, name, hosts, patterns = [], rules = null }] of clip.sites.entries()) {
      const site = read[i]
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

describe('the commands on a video link', () => {
  const { commands, menus } = manifest.contributes
  const pattern = new RegExp(/linkUrl =~ '(.+)'$/.exec(commands[0].when)[1])

  it('are on the links with a video, and no other', () => {
    assert.deepEqual(menus.link.map(({ command }) => command), commands.map(({ id }) => id))
    for (const url of ['https://www.bilibili.com/video/BV1xx411c7mD', 'https://m.bilibili.com/video/av170001?p=2', 'https://bilibili.com/zh-Hans/video/BV1xx411c7mD/', 'http://b23.tv/abc123', 'https://weibo.com/tv/show/1034:5000000000000001?from=x', 'https://video.weibo.com/show?fid=1034:5000000000000001', 'https://x.com/example/status/1000000001?s=20', 'https://www.threads.com/@example/post/Example1', 'https://www.instagram.com/reel/Example1/', 'http://xhslink.com/o/Example1', 'https://v.kuaishou.com/ExAmPl', 'https://v.m.chenzhongtech.com/fw/photo/3xexample000001?cc=share', 'https://www.tiktok.com/@example.user/video/1000000001?lang=en', 'https://vt.tiktok.com/ExAmPl/', 'https://www.tiktok.com/t/ExAmPl/', 'https://bsky.app/profile/example.com/post/3kexample1', 'https://www.loom.com/share/0123456789abcdef0123456789abcdef?sid=1', 'https://clips.twitch.tv/ExampleClipSlug-1', 'https://www.twitch.tv/example/clip/ExampleClipSlug-1?filter=clips', 'https://m.twitch.tv/clip/ExampleClipSlug-1', 'https://kick.com/example/clips/clip_01EXAMPLE?sort=view', 'https://streamable.com/abc123', 'https://i.imgur.com/ExAmPlE.mp4', 'https://www.ted.com/talks/a_talk', 'https://framatube.org/w/ExAmPlE', 'https://odysee.com/@Example:8/a-talk:e', 'https://rumble.com/v1abcd-a-talk.html', 'https://pin.it/ExAmPlE', 'https://www.pinterest.co.uk/pin/123/', 'https://www.reddit.com/r/example/comments/abc123/a_talk/', 'https://www.reddit.com/r/example/s/ExAmPlE', 'https://v.redd.it/abc', 'https://example.tumblr.com/post/123/a-talk', 'https://www.tumblr.com/example/123', 'https://archive.org/details/example', 'https://www.facebook.com/watch/?v=123', 'https://m.facebook.com/reel/123', 'https://www.facebook.com/example/videos/123/', 'https://www.facebook.com/share/v/ExAmPlE/', 'https://fb.watch/ExAmPlE/', 'https://www.youtube.com/watch?v=ExAmPlE_123', 'https://m.youtube.com/shorts/ExAmPlE_123', 'https://youtu.be/ExAmPlE_123?si=a']) assert.match(url, pattern)
    for (const url of ['https://www.bilibili.com/', 'https://www.bilibili.com/opus/1', 'https://www.bilibili.com/bangumi/play/ep1', 'https://notbilibili.com/video/1', 'https://example.com/?u=https://www.bilibili.com/video/1', 'https://b23.tv/', 'https://x.com/example', 'https://www.instagram.com/example/', 'https://www.threads.com/@example', 'https://www.xiaohongshu.com/user/profile/1', 'https://www.kuaishou.com/profile/3xexample', 'https://www.tiktok.com/@example', 'https://www.tiktok.com/@example/photo/1000000001', 'https://bsky.app/profile/example.com', 'https://www.loom.com/looms/videos', 'https://www.twitch.tv/example', 'https://www.twitch.tv/videos/1000000001', 'https://kick.com/example', 'https://kick.com/example/clips', 'https://www.reddit.com/r/example/', 'https://www.pinterest.com/example/board/', 'https://rumble.com/c/example', 'https://www.ted.com/speakers/example', 'https://archive.org/search?query=a', 'https://www.facebook.com/example', 'https://www.facebook.com/example/posts/123', 'https://www.youtube.com/@example', 'https://www.youtube.com/playlist?list=a']) assert.doesNotMatch(url, pattern)
  })

  it('have conditions atomd takes', () => {
    for (const { when } of commands) assert.ok(when.length <= 4000)
  })

  it('go with their grants when no site has a video', async () => {
    const files = await plugin(sites.filter(({ media }) => !media))
    assert.deepEqual(JSON.parse(files.get('nsh.json')).capabilities, { host: [] })
    assert.equal(JSON.parse(files.get('manifest.json')).contributes.commands, undefined)
    assert.match(files.get('App.tsx'), /^(import "\.\/[^"]+\?url";\n)+$/)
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
    ['a video link of another host', { media: ['other.com/video/*'] }, /one of the site's hosts/],
    ['a video link without a path', { media: ['example.com'] }, /must start with|no path/],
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
  const takes = ({ media, ...one }, link) => reads(one, new URL(link)) || onMedia(media?.links ?? [], link)
  for (const site of sites) for (const link of site.links) assert.deepEqual(sites.filter((one) => takes(one, link)).map(({ id }) => id), [site.id])
})
