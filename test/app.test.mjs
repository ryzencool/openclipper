// The plugin's own code as atomd runs it, over a made-up host and network: a
// link's command pressed, up to the note with the file in it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileName, place, placeWords } from '../app/note.ts'
import { paragraphs } from '../app/text.ts'
import { plugin } from '../tools/lib/plugin.mjs'
import { loadSites } from '../tools/lib/sites.mjs'

const CODE = (await plugin(loadSites())).get('App.tsx').replace(/^import .*\n/gm, '')
const run = new Function('host', 'fetch', 'readdir', 'unlink', CODE)

const LINK = 'https://www.bilibili.com/video/BV1000000001?p=2'
const NOTE = `Watch [this](${LINK}) tonight.\n\nAnd write.\n`
const VIEW = { bvid: 'BV1000000001', title: 'A: talk', pic: 'http://i0.example/a.jpg', pages: [{ cid: 11, part: 'Opening' }, { cid: 22, part: 'Middle' }] }
const DASH = { dash: { audio: [{ baseUrl: 'https://cdn.example/low', bandwidth: 1, codecs: 'mp4a.40.2' }, { baseUrl: 'https://cdn.example/high', backupUrl: ['https://spare.example/high'], bandwidth: 2, codecs: 'mp4a.40.2' }, { baseUrl: 'https://cdn.example/other', bandwidth: 3, codecs: 'ec-3' }] } }
const WHOLE = { durl: [{ url: 'https://cdn.example/whole.mp4', backup_url: null }] }

const DOUYIN = 'https://v.douyin.com/ExAmPlE/'
const file = (name, height, is_h265, data_size) => ({ is_h265, play_addr: { width: (height * 16) / 9, height, data_size, url_list: [`https://cdn.example/${name}`, `https://spare.example/${name}`] } })
const POST = {
  desc: 'A </script> talk #topic',
  series_paid_info: { item_price: 0 },
  // The site's own limit, not the author's.
  video_control: { allow_download: false, download_info: { fail_info: { reason: 'video_duration' } } },
  video: {
    origin_cover: { url_list: ['https://p.example/a.webp', 'https://p.example/a.jpeg?x=1'] },
    bit_rate: [{ ...file('silent', 1080, 0, 850), format: 'dash' }, { ...file('silent-small', 360, 0, 50), format: 'dash' }, file('4k', 2160, 1, 900), file('1080', 1080, 0, 800), file('720', 720, 0, 500), file('small', 576, 1, 100)],
  },
}

function atomd({ post = POST, view = { code: 0, data: VIEW }, notes = { 'Notes/A.md': NOTE }, handlers = {}, redirect, subtitles = [] } = {}) {
  const listeners = new Map()
  const app = { asked: [], calls: [], toasts: [], about: [], status: [], removed: [], notes }
  const emit = (name, data) => listeners.get(name)?.forEach((listener) => listener(data))
  const answers = {
    'atomd.data.download': ({ to }) => {
      emit('atomd.data.progress', { to, received: 50, total: 100 })
      return { path: to, size: 100 }
    },
    'atomd.data.cancelDownload': () => null,
    'atomd.dialog.confirm': () => true,
    'atomd.media.write': ({ to }) => ({ path: to, size: 10 }),
    'atomd.commands.run': () => true,
    // A message with a way on: not taken, unless the test says so.
    'atomd.toast.show': ({ message }, { toasts }) => void toasts.push(message) ?? false,
    'atomd.voice.listModels': () => [{ id: 'system/default', stt: false }, { id: 'mine/whisper', stt: true }],
    'atomd.voice.transcribe': () => ({ text: 'Hello. Bye.', segments: [{ startMs: 0, endMs: 900, text: 'Hello.' }, { startMs: 1000, endMs: 1900, text: 'Bye.' }] }),
    'atomd.vault.attach': ({ to, name }) => ({ link: `${to.split('/').at(-1).replace('.md', '')}.assets/${name}` }),
    'atomd.vault.read': ({ path }) => ({ text: notes[path], hash: String(notes[path].length) }),
    'atomd.vault.edit': ({ path, edits: [{ find, replace }], ifHash }) => {
      if (ifHash !== String(notes[path].length)) throw new Error('ERR_CONFLICT: changed')
      assert.equal(find, notes[path])
      notes[path] = replace
    },
    'atomd.web.render': ({ url }) => {
      const answer = JSON.stringify(post).replace(/</g, '\\u003c')
      return { html: `<html><head><script type="application/json" id="atomd-douyin">${answer}</script></head><body></body></html>`, url, ready: true }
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
      if (name === 'atomd.toast.show') app.toasts.push(data.message), app.about.push(data.path)
      else if (name === 'atomd.statusBar.set') app.status.push(data.text)
      else assert.fail(name)
    },
  }
  const fetch = async (url, init) => {
    app.asked.push({ url, headers: init.headers })
    if (redirect instanceof Error) throw redirect
    if (redirect && url.startsWith('https://b23.tv/')) return new Response(null, { status: 302, headers: { location: redirect } })
    if (url === DOUYIN) return new Response(null, { status: 302, headers: { location: 'https://www.iesdouyin.com/share/video/7000000000000000001/?region=CN' } })
    if (url.includes('/view?')) return Response.json(view)
    if (url.includes('/player/v2?')) return Response.json({ code: 0, data: { need_login_subtitle: !subtitles.length, subtitle: { subtitles: subtitles.length ? [{ subtitle_url: '//subtitles.example/1.json' }] : [] } } })
    if (url === 'https://subtitles.example/1.json') return Response.json({ body: subtitles })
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
    // Which note it is about is said all along.
    assert.deepEqual(app.about, ['Notes/A.md'])
    const [download, picture] = app.of('atomd.data.download')
    assert.equal(download.url, 'https://cdn.example/whole.mp4')
    assert.equal(download.headers.Referer, 'https://www.bilibili.com/')
    assert.match(app.asked[1].url, /bvid=BV1000000001&cid=22&/)
    // With the site's picture as its cover.
    assert.equal(picture.url, 'https://i0.example/a.jpg@1280w.jpg')
    const [covered] = app.of('atomd.media.write')
    assert.deepEqual([covered.cover, covered.tracks.map(({ from, kind }) => [from, kind])], [picture.to, [[download.to, 'video'], [download.to, 'audio']]])
    assert.equal(app.of('atomd.vault.attach')[0].from, covered.to)
    assert.deepEqual(app.status, ['Finding the video…', 'Downloading 50%', null])
    // What it downloaded, and what an earlier run left; nothing else.
    assert.ok(app.removed.includes(download.to) && app.removed.includes('1700000000000.mp4.part') && !app.removed.includes('keep.json'))
  })

  it('asks what only the page can ask for in the page, drawn out of sight', async () => {
    const note = `[this](${DOUYIN})\n`
    const app = atomd({ notes: { 'Notes/A.md': note } })
    app.press('save-video', DOUYIN)
    await app.done()
    const [asked] = app.of('atomd.web.render')
    assert.deepEqual([asked.url, asked.userAgent, asked.timeout], ['https://www.douyin.com/video/7000000000000000001', 'desktop', 30_000])
    assert.match(asked.ready, /aweme_id=7000000000000000001'/)
    // A check that a person is there is the user's to pass.
    assert.match(asked.show, /verifycenter/)
    // The largest every player plays.
    const [download, picture] = app.of('atomd.data.download')
    assert.deepEqual([download.url, download.headers.Referer, picture.url], ['https://cdn.example/1080', 'https://www.douyin.com/', 'https://p.example/a.jpeg?x=1'])
    assert.deepEqual(app.toasts, ['Saved “A </script> talk”'])

    const heard = atomd({ notes: { 'Notes/A.md': note } })
    heard.press('save-audio', DOUYIN)
    await heard.done()
    assert.deepEqual(heard.of('atomd.data.download').map(({ url }) => url), ['https://cdn.example/small'])
  })

  it('says why a page it had drawn holds no video', async () => {
    const said = async (options) => {
      const app = atomd({ notes: { 'Notes/A.md': `[this](${DOUYIN})\n` }, ...options })
      app.press('save-video', DOUYIN)
      await app.done()
      assert.deepEqual(app.of('atomd.data.download'), [])
      return app.toasts.at(-1)
    }
    const words = await Promise.all([
      said({ post: { ...POST, series_paid_info: { item_price: 100 } } }),
      said({ post: { ...POST, images: [{}] } }),
      said({ post: { ...POST, video_control: { allow_download: false, download_info: { fail_info: { reason: 'only_self' } } } } }),
      said({ handlers: { 'atomd.web.render': () => { throw new Error('did not load') } } }),
      said({ handlers: { 'atomd.web.render': () => ({ html: '<html></html>', url: DOUYIN, ready: false }) } }),
      said({ handlers: { 'atomd.web.render': () => ({ html: '<html><iframe id="" src="https://rmc.bytedance.com/verifycenter/captcha/v2?from=iframe"></iframe></html>', url: DOUYIN, ready: true }) } }),
    ])
    assert.match(words[2], /author turned off downloads/)
    assert.match(words[5], /pass its check/)
    assert.equal(new Set(words).size, 6, words.join('\n'))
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

  it('writes down what is said, from the smallest sound, and keeps no file', async () => {
    const app = atomd()
    app.press('save-text')
    await app.done()
    assert.equal(app.notes['Notes/A.md'], `Watch [this](${LINK}) tonight.\n\nHello. Bye.\n\nAnd write.\n`)
    assert.deepEqual(app.of('atomd.data.download').map(({ url }) => url), ['https://cdn.example/low'])
    const [{ to }] = app.of('atomd.media.write')
    assert.deepEqual(app.of('atomd.voice.transcribe'), [{ from: to, timestamps: true }])
    assert.ok(app.removed.includes(to))
    assert.deepEqual(app.of('atomd.vault.attach'), [])
    assert.deepEqual(app.status, ['Finding the video…', 'Downloading 50%', 'Writing it down…', null])
  })

  it('takes the subtitles any visitor gets, without a model or a download', async () => {
    const app = atomd({ subtitles: [{ from: 0, to: 1, content: '大家好' }, { from: 1, to: 2, content: '今天讲两件事。' }], handlers: { 'atomd.voice.listModels': () => [] } })
    app.press('save-text')
    await app.done()
    assert.match(app.notes['Notes/A.md'], /tonight\.\n\n大家好 今天讲两件事。\n\nAnd/)
    assert.deepEqual(app.of('atomd.data.download'), [])
  })

  it('says that a model is missing before it downloads', async () => {
    const app = atomd({ handlers: { 'atomd.voice.listModels': () => [{ id: 'system/default', stt: false }] } })
    app.press('save-text')
    await app.done()
    assert.deepEqual(app.toasts, ['Saving as text needs a speech to text model'])
    assert.deepEqual(app.of('atomd.commands.run'), [])
    assert.deepEqual(app.of('atomd.data.download'), [])
  })

  it('leads to the settings for the model', async () => {
    const app = atomd({ handlers: { 'atomd.voice.listModels': () => [], 'atomd.toast.show': ({ action }) => action === 'Settings' } })
    app.press('save-text')
    await app.done()
    assert.deepEqual(app.of('atomd.commands.run'), [{ id: 'atomd:settings' }])
  })

  it('tries again when asked', async () => {
    let failed = false
    const app = atomd({
      handlers: {
        'atomd.data.download': ({ to }) => {
          if (!failed) throw ((failed = true), new Error('ERR_NETWORK: offline'))
          return { path: to }
        },
        'atomd.toast.show': ({ message, path, action }) => {
          // Not atomd's code for it.
          assert.deepEqual([message, path], ['Couldn’t save it: offline', 'Notes/A.md'])
          return action === 'Try again'
        },
      },
    })
    app.press('save-video')
    await app.done()
    while (!app.toasts.length) await new Promise((resolve) => setTimeout(resolve, 2))
    assert.deepEqual(app.toasts, ['Saved “A: talk P2 Middle”'])
  })

  it('keeps the video when its picture can’t be had', async () => {
    const app = atomd({
      handlers: {
        'atomd.data.download': ({ url, to }) => {
          if (url.includes('.jpg')) throw new Error('HTTP 404')
          return { path: to }
        },
      },
    })
    app.press('save-video')
    await app.done()
    assert.deepEqual([app.toasts, app.of('atomd.media.write')], [['Saved “A: talk P2 Middle”'], []])
    assert.equal(app.of('atomd.vault.attach')[0].from, app.of('atomd.data.download')[0].to)
  })

  it('leaves the note alone when nothing is said', async () => {
    const app = atomd({ handlers: { 'atomd.voice.transcribe': () => ({ text: ' ', segments: [] }) } })
    app.press('save-text')
    await app.done()
    assert.deepEqual([app.toasts, app.notes['Notes/A.md']], [['Nothing is said in it'], NOTE])
  })

  it('is quiet when the phone stopped it', async () => {
    const app = atomd({ handlers: { 'atomd.data.download': () => { throw new Error('ERR_CANCELLED: The download was cancelled.') } } })
    app.press('save-video')
    await app.done()
    assert.deepEqual(app.toasts, [])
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
      assert.deepEqual(app.calls.filter(([name]) => name !== 'atomd.toast.show'), [])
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

it('a video with the cover takes the place of the page’s picture', () => {
  const page = '---\nsource: https://v/1\n---\n\n![](A.assets/a.jpg)\n\nText\n\n![](b.jpg)\n'
  assert.equal(place(page, 'https://v/1', '![](a.mp4)', true), '---\nsource: https://v/1\n---\n\n![](a.mp4)\n\nText\n\n![](b.jpg)\n')
  assert.match(place(page, 'https://v/1', '![](a.mp4)'), /a\.mp4\)\n\n!\[\]\(A\.assets/)
  // A picture in a line of text is the user's.
  assert.match(place('![](a.jpg) mine\n', 'https://v/1', '![](a.mp4)', true), /mine/)
})

describe('what was said, as text', () => {
  it('goes to the end of a clipped page', () => {
    assert.equal(placeWords('---\nsource: https://v/1\n---\n![](a.jpg)\n', 'https://v/1', 'One\n\nTwo'), '---\nsource: https://v/1\n---\n![](a.jpg)\n\nOne\n\nTwo\n')
  })

  it('breaks at a sentence, a silence, or when it gets long', () => {
    const line = (text, from = 0, to = from) => ({ from, to, text })
    const sentence = `${'字'.repeat(99)}。`
    assert.equal(paragraphs([line(sentence.repeat(3))]), `${sentence.repeat(2)}\n\n${sentence}`)
    assert.equal(paragraphs([line('a'.repeat(120), 0, 1), line('b', 1, 2), line('c', 9, 10)]), `${'a'.repeat(120)} b\n\nc`)
    assert.equal(paragraphs(Array.from({ length: 50 }, () => line('十个字十个字十个字呀'))).split('\n\n').length, 2)
    assert.equal(paragraphs([line(' '), line('')]), '')
  })

  it('is read as it was said, not as Markdown', () => {
    assert.equal(paragraphs([{ from: 0, to: 1, text: '# 1 *x* [a]' }]), '\\# 1 \\*x\\* \\[a\\]')
    assert.equal(paragraphs([{ from: 0, to: 1, text: '3. 14' }]), '3\\. 14')
    assert.equal(paragraphs([{ from: 0, to: 1, text: 'v1.5 is out. Yes.' }]), 'v1.5 is out. Yes.')
  })
})

it('a title is a file name every system takes', () => {
  assert.equal(fileName('A/B: "c"? [d]#e|f'), 'A B c d e f')
  assert.equal(fileName('...'), 'video')
  assert.equal(fileName('.. a. '), 'a')
  assert.equal([...fileName('视'.repeat(200))].length, 80)
})
