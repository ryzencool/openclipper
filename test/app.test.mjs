// The plugin's own code as atomd runs it, over a made-up host and network: a
// link's command pressed, up to the note with the file in it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileName, place } from '../app/note.ts'
import { plugin } from '../tools/lib/plugin.mjs'
import { loadSites } from '../tools/lib/sites.mjs'

const CODE = (await plugin(loadSites())).get('App.tsx').replace(/^import .*\n/gm, '')
const run = new Function('host', 'fetch', 'readdir', 'unlink', CODE)

const LINK = 'https://www.bilibili.com/video/BV1000000001?p=2'
const NOTE = `Watch [this](${LINK}) tonight.\n\nAnd write.\n`
const VIEW = { bvid: 'BV1000000001', title: 'A: talk', pages: [{ cid: 11, part: 'Opening' }, { cid: 22, part: 'Middle' }] }
const DASH = { dash: { audio: [{ baseUrl: 'https://cdn.example/low', bandwidth: 1, codecs: 'mp4a.40.2' }, { baseUrl: 'https://cdn.example/high', backupUrl: ['https://spare.example/high'], bandwidth: 2, codecs: 'mp4a.40.2' }, { baseUrl: 'https://cdn.example/other', bandwidth: 3, codecs: 'ec-3' }] } }
const WHOLE = { durl: [{ url: 'https://cdn.example/whole.mp4', backup_url: null }] }

function atomd({ view = { code: 0, data: VIEW }, notes = { 'Notes/A.md': NOTE }, handlers = {}, redirect } = {}) {
  const listeners = new Map()
  const app = { asked: [], calls: [], toasts: [], status: [], removed: [], notes }
  const emit = (name, data) => listeners.get(name)?.forEach((listener) => listener(data))
  const answers = {
    'atomd.data.download': ({ to }) => {
      emit('atomd.data.progress', { to, received: 50, total: 100 })
      return { path: to, size: 100 }
    },
    'atomd.data.cancelDownload': () => null,
    'atomd.dialog.confirm': () => true,
    'atomd.media.write': ({ to }) => ({ path: to, size: 10 }),
    'atomd.vault.attach': ({ to, name }) => ({ link: `${to.split('/').at(-1).replace('.md', '')}.assets/${name}` }),
    'atomd.vault.read': ({ path }) => ({ text: notes[path], hash: String(notes[path].length) }),
    'atomd.vault.edit': ({ path, edits: [{ find, replace }], ifHash }) => {
      if (ifHash !== String(notes[path].length)) throw new Error('ERR_CONFLICT: changed')
      assert.equal(find, notes[path])
      notes[path] = replace
    },
    ...handlers,
  }
  const host = {
    params: { locale: 'en' },
    on(name, listener) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener])
      return () => listeners.set(name, listeners.get(name).filter((one) => one !== listener))
    },
    async call(name, data) {
      app.calls.push([name, data])
      assert.ok(answers[name], name)
      return answers[name](data, app)
    },
    post(name, data) {
      if (name === 'atomd.toast.show') app.toasts.push(data.message)
      else if (name === 'atomd.statusBar.set') app.status.push(data.text)
      else assert.fail(name)
    },
  }
  const fetch = async (url, init) => {
    app.asked.push({ url, headers: init.headers })
    if (redirect instanceof Error) throw redirect
    if (redirect && url.startsWith('https://b23.tv/')) return new Response(null, { status: 302, headers: { location: redirect } })
    if (url.includes('/view?')) return Response.json(view)
    return Response.json({ code: 0, data: url.includes('fnval=16') ? DASH : WHOLE })
  }
  run(host, fetch, async () => ['1700000000000.mp4.part', 'keep.json'], async (path) => void app.removed.push(path))
  return Object.assign(app, {
    emit,
    press: (id, url = LINK) => emit('atomd.commands.invoked', { id, context: { menu: 'link', path: 'Notes/A.md', link: { url } } }),
    async done() {
      for (let i = 0; app.status.at(-1) !== null; i++) {
        assert.ok(i < 500, 'it never ended')
        await new Promise((resolve) => setTimeout(resolve, 2))
      }
    },
    of: (name) => app.calls.filter(([one]) => one === name).map(([, data]) => data),
  })
}

describe('saving from a link', () => {
  it('puts the video under the paragraph with the link', async () => {
    const app = atomd()
    app.press('save-video')
    await app.done()
    assert.deepEqual(app.toasts, ['Saved “A: talk P2 Middle”'])
    assert.equal(app.notes['Notes/A.md'], `Watch [this](${LINK}) tonight.\n\n![](A.assets/A talk P2 Middle.mp4)\n\nAnd write.\n`)
    const [download] = app.of('atomd.data.download')
    assert.equal(download.url, 'https://cdn.example/whole.mp4')
    assert.equal(download.headers.Referer, 'https://www.bilibili.com/')
    assert.match(app.asked[1].url, /bvid=BV1000000001&cid=22&/)
    assert.deepEqual(app.of('atomd.media.write'), [])
    assert.deepEqual(app.status, ['Finding the video…', 'Downloading 50%', null])
    // What it downloaded, and what an earlier run left; nothing else.
    assert.ok(app.removed.includes(download.to) && app.removed.includes('1700000000000.mp4.part') && !app.removed.includes('keep.json'))
  })

  it('takes the best sound alone, from a spare server when the first fails', async () => {
    const app = atomd({
      handlers: {
        'atomd.data.download': ({ url, to }) => {
          if (url.startsWith('https://cdn.')) throw new Error('HTTP 403')
          return { path: to }
        },
      },
    })
    app.press('save-audio')
    await app.done()
    assert.deepEqual(app.of('atomd.data.download').map(({ url }) => url), ['https://cdn.example/high', 'https://spare.example/high'])
    const [{ to, tracks }] = app.of('atomd.media.write')
    assert.deepEqual(tracks, [{ from: app.of('atomd.data.download')[1].to, kind: 'audio' }])
    assert.deepEqual(app.of('atomd.vault.attach'), [{ to: 'Notes/A.md', name: 'A talk P2 Middle.m4a', from: to }])
  })

  it('follows a short link', async () => {
    const app = atomd({ redirect: 'https://www.bilibili.com/video/BV1000000001?p=1&share=x' })
    app.press('save-video', 'https://b23.tv/abc')
    await app.done()
    assert.deepEqual(app.toasts, ['Saved “A: talk P1 Opening”'])
    assert.match(app.notes['Notes/A.md'], /^!\[\]\(A\.assets\/A talk P1 Opening\.mp4\)\n\nWatch/)
  })

  for (const [what, options, why, link] of [
    ['an episode', { view: { code: 0, data: { ...VIEW, redirect_url: 'https://www.bilibili.com/bangumi/play/ep1' } } }, 'A paid video or an episode can’t be saved'],
    ['a paid video', { view: { code: 0, data: { ...VIEW, is_upower_exclusive: true } } }, 'A paid video or an episode can’t be saved'],
    ['a video taken down', { view: { code: 62002 } }, 'The video was taken down'],
    ['a refusal', { view: { code: -352 } }, 'The site refused; try again later'],
    ['a short link to a post', { redirect: 'https://www.bilibili.com/opus/1' }, 'There is no video behind this link', 'https://b23.tv/abc'],
  ]) {
    it(`says so and downloads nothing: ${what}`, async () => {
      const app = atomd(options)
      app.press('save-video', link)
      await app.done()
      assert.deepEqual(app.toasts, [why])
      assert.deepEqual(app.calls, [])
      assert.equal(app.notes['Notes/A.md'], NOTE)
    })
  }

  it('stops when asked, without a word, and goes on with the next', async () => {
    let cancel
    const app = atomd({
      handlers: {
        'atomd.data.download': ({ to }) => (cancel ? { path: to } : new Promise((_, reject) => { cancel = () => reject(new Error('ERR_CANCELLED')) })),
        'atomd.data.cancelDownload': () => cancel(),
      },
    })
    app.press('save-video')
    app.press('save-audio')
    while (!cancel) await new Promise((resolve) => setTimeout(resolve, 2))
    assert.equal(app.status.at(-1), 'Finding the video… · 1 more')
    app.emit('atomd.statusBar.pressed', {})
    await app.done()
    assert.deepEqual(app.toasts, ['Saved “A: talk P2 Middle”'])
    assert.equal(app.of('atomd.vault.attach').length, 1)
  })

  it('keeps what the user wrote meanwhile', async () => {
    let written = false
    const app = atomd({
      handlers: {
        'atomd.vault.read': ({ path }, { notes }) => {
          const read = { text: notes[path], hash: String(notes[path].length) }
          if (!written) notes[path] += 'More.\n'
          written = true
          return read
        },
      },
    })
    app.press('save-video')
    await app.done()
    assert.match(app.notes['Notes/A.md'], /tonight\.\n\n!\[\].*\n\nAnd write\.\nMore\.\n$/)
  })
})

it('a network that fails is not a link without a video', async () => {
  const app = atomd({ redirect: new TypeError('offline') })
  app.press('save-video', 'https://b23.tv/abc')
  await app.done()
  assert.deepEqual(app.toasts, ['Couldn’t save it: offline'])
})

describe('where the file goes in a note', () => {
  const embed = '![](a.mp4)'
  for (const [what, text, wanted] of [
    ['after the paragraph with the link', 'One\nx https://v/1 y\nTwo\n\nThree\n', 'One\nx https://v/1 y\nTwo\n\n![](a.mp4)\n\nThree\n'],
    ['at the end of the note', 'https://v/1', 'https://v/1\n\n![](a.mp4)\n'],
    ['first, when only the properties have the link', '---\nsource: https://v/1\n---\n\nText\n', '---\nsource: https://v/1\n---\n\n![](a.mp4)\n\nText\n'],
    ['with the line ends of the note', 'https://v/1\r\n\r\nB\r\n', 'https://v/1\r\n\r\n![](a.mp4)\r\n\r\nB\r\n'],
  ]) it(what, () => assert.equal(place(text, 'https://v/1', embed), wanted))
})

it('a title is a file name every system takes', () => {
  assert.equal(fileName('A/B: "c"? [d]#e|f'), 'A B c d e f')
  assert.equal(fileName('...'), 'video')
  assert.equal(fileName('.. a. '), 'a')
  assert.equal([...fileName('视'.repeat(200))].length, 80)
})
