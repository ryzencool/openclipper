// The plugin's own code as atomd runs it, over a made-up host and network: a
// link's command pressed, up to the note with the file in it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileName, place, placeOver, placeWords } from '../app/note.ts'
import { paragraphs } from '../app/text.ts'
import { stream } from '../lib/hls.ts'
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

function atomd({ web, post = POST, view = { code: 0, data: VIEW }, notes = { 'Notes/A.md': NOTE }, handlers = {}, redirect, subtitles = [] } = {}) {
  const listeners = new Map()
  const app = { asked: [], calls: [], toasts: [], about: [], failed: [], status: [], removed: [], notes }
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
    'atomd.toast.show': ({ message, failed }, app) => void (app.toasts.push(message), app.failed.push(Boolean(failed))) ?? false,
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
      if (name === 'atomd.toast.show') app.toasts.push(data.message), app.about.push(data.path), app.failed.push(Boolean(data.failed))
      else if (name === 'atomd.statusBar.set') app.status.push(data.text)
      else assert.fail(name)
    },
  }
  const fetch = async (url, init) => {
    app.asked.push({ url, headers: init.headers })
    if (redirect instanceof Error) throw redirect
    if (web) return web(url, init) ?? assert.fail(url)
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
    assert.deepEqual([app.about, app.failed], [['Notes/A.md'], [false]])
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
      assert.deepEqual([app.toasts, app.failed], [[why], [true]])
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

// ---- The sites with whole MP4s ------------------------------------------------------

/** An answer as `fetch` gives it, from `url`. */
const answer = (body, url = '', status = 200) => Object.defineProperty(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }), 'url', { value: url })
const script = (data) => `<script type="application/json" data-sjs>${JSON.stringify(data)}</script>`

/** The command `id` on `link` in a note, with the network `web`. */
async function press(id, link, web, options = {}) {
  const app = atomd({ notes: { 'Notes/A.md': `[this](${link})\n` }, web, ...options })
  app.press(id, link)
  await app.done()
  return app
}
const downloads = (app) => app.of('atomd.data.download').map(({ url }) => url)
const names = (app) => app.of('atomd.vault.attach').map(({ name }) => name)

describe('X', () => {
  const LINK = 'https://x.com/example/status/1000000001'
  const item = (name, type = 'video') => ({
    type,
    thumbnail_url: `https://pbs.example/${name}.jpg`,
    width: 1920,
    height: 1080,
    formats: [
      { url: `https://video.example/${name}.m3u8`, container: 'm3u8' },
      ...[['480x270', 256_000], ['1280x720', 2_176_000], ['1920x1080', 10_368_000]].map(([size, bitrate]) => ({ url: `https://video.example/${name}/vid/avc1/${size}/a.mp4`, bitrate, container: 'mp4', codec: 'h264' })),
    ],
  })
  const tweet = (all, more = {}) => () => Response.json({ code: 200, tweet: { text: 'A launch\nseen from afar https://t.co/x', author: { screen_name: 'example' }, media: { all }, ...more } })
  const file = (name, size) => `https://video.example/${name}/vid/avc1/${size}/a.mp4`

  it('takes the largest for the video, the best sound, the smallest to write down', async () => {
    const web = tweet([item('a')])
    const video = await press('save-video', LINK, web)
    assert.deepEqual([video.asked[0].url, ...downloads(video)], ['https://api.fxtwitter.com/status/1000000001', file('a', '1920x1080'), 'https://pbs.example/a.jpg'])
    assert.deepEqual(names(video), ['A launch.mp4'])
    assert.deepEqual(downloads(await press('save-audio', LINK, web)), [file('a', '1280x720')])
    assert.deepEqual(downloads(await press('save-text', LINK, web)), [file('a', '480x270')])
  })

  it('takes all of a post, the one a link means, or the quoted post’s', async () => {
    const web = tweet([item('a'), { type: 'photo' }, item('b')])
    const app = await press('save-video', LINK, web)
    assert.deepEqual(names(app), ['A launch 1.mp4', 'A launch 2.mp4'])
    assert.equal(app.notes['Notes/A.md'], `[this](${LINK})\n\n![](A.assets/A launch 1.mp4)\n\n![](A.assets/A launch 2.mp4)\n`)
    assert.deepEqual(app.status, ['Finding the video…', 'Downloading 1/2 · 50%', 'Downloading 2/2 · 50%', null])
    assert.deepEqual(downloads(await press('save-video', `${LINK}/video/3`, web)), [file('b', '1920x1080'), 'https://pbs.example/b.jpg'])
    const quoted = await press('save-video', LINK, tweet([], { quote: { text: 'Quoted', media: { all: [item('q')] } } }))
    assert.deepEqual(names(quoted), ['Quoted.mp4'])
  })

  it('knows that a GIF has no sound', async () => {
    const app = await press('save-video', LINK, tweet([item('a', 'gif')]))
    assert.deepEqual(app.of('atomd.media.write')[0].tracks.map(({ kind }) => kind), ['video'])
    const heard = await press('save-audio', LINK, tweet([item('a', 'gif')]))
    assert.deepEqual([heard.toasts, downloads(heard)], [['This video has no sound'], []])
  })

  it('says why there is none', async () => {
    const said = async (web) => (await press('save-video', LINK, web)).toasts[0]
    assert.equal(await said(tweet([{ type: 'photo' }])), 'There is no video behind this link')
    assert.equal(await said(() => answer({ code: 404 }, '', 404)), 'The video was taken down')
    assert.equal(await said(() => answer({ code: 401 }, '', 401)), 'This video can only be watched signed in')
  })
})

describe('微博', () => {
  const LINK = 'https://weibo.com/1000000001/ExAmPlE01'
  const VIDEO = { mid: 5000000000000001, title: '示例的微博视频', text: '<a href="//huati">#示例#</a> 一段话<br />第二行', cover_image: '//wx.example/a.jpg', urls: { '高清 1080P': '//f.example/1080.mp4', '高清 720P': '//f.example/720.mp4', '标清 480P': '//f.example/480.mp4' } }
  const page = (status) => `<script>var $render_data = [${JSON.stringify({ status })}][0] || {};</script>`
  const filmed = { page_info: { type: 'video', object_id: '1034:5000000000000002' } }
  const site = (status, video = VIDEO) => (url) => {
    if (url.includes('genvisitor2')) return new Response('window.visitor_gray_callback && visitor_gray_callback({"data":{"sub":"s","subp":"p"}});')
    if (url.startsWith('https://m.weibo.cn/detail/')) return new Response(typeof status === 'string' ? status : page(status))
    if (url.startsWith('https://h5.video.weibo.com/api/component')) return Response.json({ data: { Component_Play_Playinfo: video } })
  }

  it('asks for the post’s video as its own page does', async () => {
    const app = await press('save-video', LINK, site(filmed))
    assert.match(app.asked.at(-1).url, /show%2F1034%3A5000000000000002$/)
    assert.deepEqual(downloads(app), ['https://f.example/1080.mp4', 'https://wx.example/a.jpg'])
    assert.deepEqual(names(app), ['一段话 第二行.mp4'])
    assert.deepEqual(downloads(await press('save-audio', LINK, site(filmed))), ['https://f.example/720.mp4'])
    assert.deepEqual(downloads(await press('save-text', LINK, site(filmed))), ['https://f.example/480.mp4'])
  })

  it('takes the video of a post passed on, and a link to the video itself', async () => {
    assert.equal(downloads(await press('save-video', LINK, site({ retweeted_status: filmed })))[0], 'https://f.example/1080.mp4')
    const app = await press('save-video', 'https://video.weibo.com/show?fid=1034:5000000000000002', site(null, { ...VIDEO, title: '示例片名' }))
    assert.deepEqual(names(app), ['示例片名.mp4'])
  })

  it('says why there is none', async () => {
    const said = async (...given) => (await press('save-video', LINK, site(...given))).toasts[0]
    assert.equal(await said({ text: 'words' }), 'There is no video behind this link')
    assert.equal(await said('<p>该微博不存在</p>'), 'The video was taken down')
    assert.equal(await said(filmed, { ...VIDEO, is_paid: true }), 'A paid video or an episode can’t be saved')
  })
})

describe('小红书', () => {
  const NOTE = 'https://www.xiaohongshu.com/explore/100000000000000000000001?xsec_token=token'
  const stream = (name, height, size, audioBitrate) => ({ masterUrl: `http://sns.example/${name}.mp4`, backupUrls: [`http://spare.example/${name}.mp4`], width: (height * 9) / 16, height, size, audioBitrate })
  const note = (more) => ({
    type: 'video',
    title: '',
    desc: '示例笔记#话题[话题]#',
    imageList: [{ url: 'http://pic.example/a.jpg' }],
    video: { media: { stream: { h264: [stream('plain', 1280, 200, 64_000)], h265: [stream('small', 1280, 100, 64_000), stream('loud', 1280, 150, 128_000)], av1: [] } } },
    ...more,
  })
  const page = (one) => answer(`<script>window.__INITIAL_STATE__={"a":undefined,"noteData":{"data":{"noteData":${JSON.stringify(one)}}}}</script>`, NOTE)

  it('takes the file every player plays, and the best sound', async () => {
    const app = await press('save-video', NOTE, () => page(note()))
    assert.deepEqual(downloads(app), ['https://sns.example/plain.mp4', 'https://pic.example/a.jpg'])
    assert.deepEqual(names(app), ['示例笔记.mp4'])
    assert.deepEqual(downloads(await press('save-audio', NOTE, () => page(note()))), ['https://sns.example/loud.mp4'])
    assert.deepEqual(downloads(await press('save-text', NOTE, () => page(note()))), ['https://sns.example/small.mp4'])
  })

  it('reads the computer’s page too, and follows a short link', async () => {
    const web = (url) => {
      if (url === 'https://xhslink.cn/o/Example') return new Response(null, { status: 302, headers: { location: NOTE } })
      return answer(`<script>window.__INITIAL_STATE__={"note":{"firstNoteId":"n","noteDetailMap":{"n":{"note":${JSON.stringify(note({ title: '标题' }))}}}}}</script>`, NOTE)
    }
    assert.deepEqual(names(await press('save-video', 'https://xhslink.cn/o/Example', web)), ['标题.mp4'])
  })

  it('says why there is none', async () => {
    const said = async (web) => (await press('save-video', NOTE, web)).toasts[0]
    assert.equal(await said(() => page(note({ type: 'normal' }))), 'There is no video behind this link')
    assert.equal(await said(() => answer('<p>404</p>', 'https://www.xiaohongshu.com/404/sec_1')), 'This link no longer opens; copy it from the site again')
    // The network failed, which says nothing about the note.
    assert.equal(await said(() => { throw new TypeError('offline') }), 'Couldn’t save it: offline')
  })
})

describe('Instagram', () => {
  const LINK = 'https://www.instagram.com/reel/Example1/'
  const page = (media) => () => new Response(`<script>{"contextJSON":${JSON.stringify(JSON.stringify({ gql_data: { shortcode_media: media } }))}}</script>`)
  const caption = { edge_media_to_caption: { edges: [{ node: { text: 'A caption\nand more' } }] } }
  const video = (name) => ({ is_video: true, video_url: `https://cdn.example/${name}.mp4`, display_url: `https://cdn.example/${name}.jpg` })

  it('takes a reel, and the videos among a post’s pictures', async () => {
    const reel = await press('save-video', LINK, page({ ...caption, ...video('a') }))
    assert.equal(reel.asked[0].url, 'https://www.instagram.com/p/Example1/embed/captioned/')
    assert.deepEqual([downloads(reel), names(reel)], [['https://cdn.example/a.mp4', 'https://cdn.example/a.jpg'], ['A caption.mp4']])
    const post = await press('save-text', LINK, page({ ...caption, edge_sidecar_to_children: { edges: [{ node: video('a') }, { node: { is_video: false } }, { node: video('b') }] } }))
    assert.deepEqual(downloads(post), ['https://cdn.example/a.mp4', 'https://cdn.example/b.mp4'])
    assert.equal(post.notes['Notes/A.md'], `[this](${LINK})\n\nHello. Bye.\n\nHello. Bye.\n`)
  })

  it('finds out from the file that it has no sound', async () => {
    const write = ({ to, tracks }) => {
      if (tracks.some(({ kind }) => kind === 'audio')) throw new Error('ERR_INVALID: “1.mp4” has no audio track.')
      return { path: to }
    }
    const heard = await press('save-audio', LINK, page(video('a')), { handlers: { 'atomd.media.write': write } })
    assert.deepEqual(heard.toasts, ['This video has no sound'])
    // One of two: the other's is kept.
    let first = true
    const one = await press('save-audio', LINK, page({ ...caption, edge_sidecar_to_children: { edges: [{ node: video('a') }, { node: video('b') }] } }), { handlers: { 'atomd.media.write': (data) => (first ? ((first = false), write(data)) : { path: data.to }) } })
    assert.deepEqual([one.toasts, names(one)], [['Saved “A caption”'], ['A caption.m4a']])
    const seen = await press('save-video', LINK, page({ ...caption, ...video('a') }), { handlers: { 'atomd.media.write': write } })
    assert.equal(seen.of('atomd.vault.attach')[0].from, seen.of('atomd.media.write').at(-1).to)
  })

  it('says why there is none', async () => {
    const said = async (web) => (await press('save-video', LINK, web)).toasts[0]
    assert.equal(await said(page({ is_video: false })), 'There is no video behind this link')
    assert.equal(await said(() => new Response('<p>may have been removed</p>')), 'The video was taken down')
  })
})

describe('Threads', () => {
  const LINK = 'https://www.threads.com/@example/post/Example1'
  const video = (name, more) => ({ video_versions: [101, 102].map((type) => ({ type, url: `https://cdn.example/${name}.mp4` })), image_versions2: { candidates: [{ width: 320, url: 'https://cdn.example/s.jpg' }, { width: 640, url: `https://cdn.example/${name}.jpg` }] }, has_audio: true, ...more })
  const post = (more) => ({ code: 'Example1', user: { username: 'example' }, caption: { text: 'Words' }, ...more })
  const page = (one) => `<html><head>${script({ thread_items: [{ post: one }] })}</head></html>`

  it('asks as a browser that opens the page, and draws it when that gives nothing', async () => {
    const app = await press('save-video', LINK, () => answer(page(post(video('a'))), LINK))
    assert.equal(app.asked[0].headers['Sec-Fetch-Mode'], 'navigate')
    assert.deepEqual([downloads(app), names(app)], [['https://cdn.example/a.mp4', 'https://cdn.example/a.jpg'], ['Words.mp4']])
    const drawn = await press('save-video', LINK, () => answer('<html></html>', LINK), { handlers: { 'atomd.web.render': ({ url }) => ({ html: page(post(video('b'))), url }) } })
    assert.equal(downloads(drawn)[0], 'https://cdn.example/b.mp4')
  })

  it('leaves out of the sound what has none', async () => {
    const web = () => answer(page(post({ carousel_media: [video('a', { has_audio: false }), {}, video('b')] })), LINK)
    assert.deepEqual(downloads(await press('save-audio', LINK, web)), ['https://cdn.example/b.mp4'])
    assert.equal(names(await press('save-video', LINK, web)).length, 2)
  })

  it('says why there is none', async () => {
    const said = async (web) => (await press('save-video', LINK, web)).toasts[0]
    assert.equal(await said(() => answer(page(post()), LINK)), 'There is no video behind this link')
    assert.equal(await said(() => answer('', 'https://www.threads.com/?error=invalid_post')), 'The video was taken down')
  })
})

describe('快手', () => {
  const LINK = 'https://www.kuaishou.com/short-video/3xexample000001'
  const file = (name, videoCodec, height, avgBitrate, more) => ({ url: `http://cdn.example/${name}`, backupUrl: [`https://spare.example/${name}`], videoCodec, width: (height * 16) / 9, height, avgBitrate, mute: false, ...more })
  const post = (representation, more) => ({ photoType: 'VIDEO', caption: '示例片段 #话题', coverUrls: [{ url: 'https://pic.example/a.jpg' }], mainMvUrls: [{ url: 'https://cdn.example/main.mp4' }], manifest: { adaptationSet: [{ representation }] }, ...more })
  const page = (...answers) => () => answer(`<script>window.INIT_STATE = ${JSON.stringify(Object.fromEntries([{ result: 1 }, ...answers].map((one, i) => [`x${i}`, one])))}</script>`, LINK)
  const shown = (...given) => page({ result: 1, photo: post(...given) })

  it('takes the file every player plays, and the smallest for its sound', async () => {
    const files = [file('plain.mp4', 'avc', 720, 1200), file('sharp.mp4', 'hevc', 1080, 1300), file('small.mp4', 'hevc', 720, 600)]
    const app = await press('save-video', LINK, shown(files))
    assert.deepEqual([downloads(app), names(app)], [['https://cdn.example/plain.mp4', 'https://pic.example/a.jpg'], ['示例片段.mp4']])
    assert.equal(app.asked[0].url, 'https://m.gifshow.com/fw/photo/3xexample000001')
    assert.deepEqual(downloads(await press('save-audio', LINK, shown(files))), ['https://cdn.example/small.mp4'])
  })

  it('takes the whole file of a post it offers as playlists', async () => {
    const files = [file('a.m3u8?x=1', 'avc-rt', 720, 1200), file('b.m3u8', 'hevc', 720, 600)]
    for (const command of ['save-video', 'save-audio']) assert.equal(downloads(await press(command, LINK, shown(files)))[0], 'https://cdn.example/main.mp4')
  })

  it('says why there is none', async () => {
    const said = async (web, link = LINK) => (await press('save-video', link, web)).toasts[0]
    assert.equal(await said(shown([], { photoType: 'VERTICAL_ATLAS' })), 'There is no video behind this link')
    assert.equal(await said(() => answer('', 'https://www.kuaishou.com/profile/3xexample'), 'https://v.kuaishou.com/ExAmPl'), 'There is no video behind this link')
    assert.equal(await said(page({ result: 223 })), 'The video was taken down')
    assert.equal(await said(page()), 'The video was taken down')
    assert.equal(await said(page({ result: 2001 })), 'The site refused; try again later')
    assert.equal(await said(shown([file('a.mp4', 'avc', 720, 1, { mute: true })])), 'Saved “示例片段”')
  })
})

describe('TikTok', () => {
  const LINK = 'https://www.tiktok.com/@example/video/1000000000000000001'
  const file = (name, CodecType, height, DataSize) => ({ CodecType, PlayAddr: { Width: height, Height: (height * 16) / 9, DataSize: String(DataSize), UrlList: [`https://cdn.example/${name}.mp4`, `https://spare.example/${name}.mp4`] } })
  const FILES = [file('sharp', 'h265_hvc1', 1080, 300), file('plain', 'h264', 576, 200), file('plainer', 'h264', 576, 150), file('small', 'h265_hvc1', 576, 100)]
  const post = (more, video) => ({ id: '1000000000000000001', desc: 'A talk #topic', author: { uniqueId: 'example', downloadSetting: 0 }, video: { originCover: 'https://pic.example/a.jpg', bitrateInfo: FILES, ...video }, ...more })
  const html = (detail) => `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.video-detail': detail } })}</script>`
  const page = (detail) => () => new Response(html(detail), { headers: { 'set-cookie': 'tt_chain_token=abc==; path=/; httponly' } })
  const shown = (...given) => page({ statusCode: 0, itemInfo: { itemStruct: post(...given) } })

  it('takes the file every player plays, with the cookie it is given for', async () => {
    const app = await press('save-video', LINK, shown())
    assert.deepEqual([downloads(app), names(app)], [['https://cdn.example/plain.mp4', 'https://pic.example/a.jpg'], ['A talk topic.mp4']])
    assert.equal(app.of('atomd.data.download')[0].headers.Cookie, 'tt_chain_token=abc==')
    assert.deepEqual(downloads(await press('save-audio', LINK, shown())), ['https://cdn.example/small.mp4'])
  })

  it('writes down the subtitles in the video’s own language', async () => {
    const captions = [{ captionFormat: 'webvtt', url: 'https://cdn.example/translated' }, { captionFormat: 'webvtt', isOriginalCaption: true, url: 'https://cdn.example/own' }]
    const vtt = 'WEBVTT\n\n\n00:00:00.000 --> 00:00:01.500\nHello\nthere.\n\n00:01:02.000 --> 00:01:03.000 align:start\nBye.\n'
    const web = (url) => (url === 'https://cdn.example/own' ? new Response(vtt) : shown({}, { claInfo: { captionInfos: captions } })())
    const app = await press('save-text', LINK, web)
    assert.deepEqual([downloads(app), app.notes['Notes/A.md']], [[], `[this](${LINK})\n\nHello there. Bye.\n`])
    assert.deepEqual(downloads(await press('save-text', LINK, shown())), ['https://cdn.example/small.mp4'])
  })

  it('says why there is none', async () => {
    const said = async (web, handlers) => (await press('save-video', LINK, web, { handlers })).toasts[0]
    assert.equal(await said(shown({ imagePost: { images: [] } })), 'There is no video behind this link')
    assert.equal(await said(shown({ author: { downloadSetting: 3 } })), 'Its author turned off downloads')
    assert.equal(await said(page({ statusCode: 10204 })), 'The video was taken down')
    // It looks at who asks: drawn, the page says what it is, but not with the cookie.
    const wait = () => new Response('Please wait...')
    const drawn = (detail) => ({ 'atomd.web.render': ({ url }) => ({ html: html(detail), url }) })
    assert.equal(await said(wait, drawn({ statusCode: 10216 })), 'This video can only be watched signed in')
    assert.equal(await said(wait, drawn({ statusCode: 0, itemInfo: { itemStruct: post() } })), 'The site refused; try again later')
  })
})

describe('a stream of pieces', () => {
  const at = 'https://cdn.example/v/'
  const list = (...lines) => ['#EXTM3U', ...lines].join('\n')
  const whole = (...lines) => list(...lines, '#EXT-X-ENDLIST')
  const read = (files, kind = 'video', options) => stream(async (url) => (url in files ? new Response(files[url]) : new Response('', { status: 404 })), `${at}all.m3u8`, kind, options)
  const urls = (parts) => parts?.map(({ url }) => url)

  it('takes the size every player plays, and the smallest for its sound', async () => {
    const files = {
      [`${at}all.m3u8`]: list(
        '#EXT-X-STREAM-INF:BANDWIDTH=900,CODECS="hvc1.1,mp4a.40.2",RESOLUTION=1920x1080', 'hevc.m3u8',
        '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1,BANDWIDTH=800,CODECS="avc1.64,mp4a.40.2",RESOLUTION=720x1280', 'high/a.m3u8?s=1',
        '#EXT-X-STREAM-INF:BANDWIDTH=300,CODECS="avc1.64,mp4a.40.2",RESOLUTION=360x640', 'low.m3u8',
      ),
      [`${at}high/a.m3u8?s=1`]: whole('#EXTINF:4,', '0.ts', '#EXTINF:4,', '/1.ts'),
      [`${at}low.m3u8`]: whole('#EXTINF:4,', 'low.ts'),
    }
    const video = await read(files)
    assert.deepEqual(urls(video.video), [`${at}high/0.ts`, 'https://cdn.example/1.ts'])
    assert.equal(video.audio, video.video)
    assert.deepEqual(urls((await read(files, 'audio')).audio), [`${at}low.ts`])
  })

  it('takes the sound of its own, and asks for everything with what it is signed with', async () => {
    const files = {
      [`${at}all.m3u8`]: list(
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Other",URI="other.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Main, first",DEFAULT=YES,URI="sound.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=800,RESOLUTION=1280x720,AUDIO="a"', 'picture.m3u8',
      ),
      [`${at}sound.m3u8?k=1`]: whole('#EXTINF:4,', 's.ts'),
      [`${at}picture.m3u8?k=1`]: whole('#EXTINF:4,', 'p.ts'),
    }
    const { video, audio } = await read(files, 'video', { query: 'k=1' })
    assert.deepEqual([urls(video), urls(audio)], [[`${at}p.ts?k=1`], [`${at}s.ts?k=1`]])
    assert.deepEqual(await read(files, 'speech', { query: 'k=1' }), { audio })
  })

  it('reads pieces of one file, a beginning and keys', async () => {
    const { video } = await read({
      [`${at}all.m3u8`]: whole(
        '#EXT-X-MEDIA-SEQUENCE:9', '#EXT-X-MAP:URI="v.mp4",BYTERANGE="100@0"', '#EXT-X-BYTERANGE:50@100', 'v.mp4', '#EXT-X-BYTERANGE:25', 'v.mp4',
        '#EXT-X-KEY:METHOD=AES-128,URI="k"', 'a.ts', '#EXT-X-KEY:METHOD=AES-128,URI="k",IV=0x000102030405060708090a0b0c0d0e0f', 'b.ts', '#EXT-X-KEY:METHOD=NONE', 'c.ts',
      ),
    })
    const key = (iv) => ({ url: `${at}k`, iv })
    assert.deepEqual(video, [
      { url: `${at}v.mp4`, range: [0, 100] },
      { url: `${at}v.mp4`, range: [100, 150] },
      { url: `${at}v.mp4`, range: [150, 175] },
      { url: `${at}a.ts`, key: key(`${'0'.repeat(31)}b`) },
      { url: `${at}b.ts`, key: key('000102030405060708090a0b0c0d0e0f') },
      { url: `${at}c.ts` },
    ])
  })

  it('gives nothing for one on air, protected, or that isn’t there', async () => {
    assert.equal(await read({ [`${at}all.m3u8`]: list('#EXTINF:4,', 'a.ts') }), null)
    assert.equal(await read({ [`${at}all.m3u8`]: whole('#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://k"', 'a.ts') }), null)
    assert.equal(await read({}), null)
  })
})

describe('sites that send their videos in pieces', () => {
  const PLAYLIST = '#EXTM3U\n#EXTINF:4,\n0.ts\n#EXTINF:4,\n1.ts\n#EXT-X-ENDLIST'
  const parts = (app) => app.of('atomd.data.download').map(({ url, parts }) => url ?? parts.map(({ url }) => url))
  const tracks = (app) => app.of('atomd.media.write').map(({ tracks, cover }) => [tracks.map(({ kind }) => kind).join(), Boolean(cover)])

  describe('Bluesky', () => {
    const LINK = 'https://bsky.app/profile/example.com/post/3kexample1'
    const author = { did: 'did:1', handle: 'example.com' }
    const video = (name) => ({ $type: 'app.bsky.embed.video#view', playlist: `https://cdn.example/${name}/playlist.m3u8`, thumbnail: `https://pic.example/${name}.jpg` })
    const post = (embed, text = 'A talk https://example.com/x') => ({ thread: { $type: 'app.bsky.feed.defs#threadViewPost', post: { uri: 'at://did:1/app.bsky.feed.post/3kexample1', author, record: { text, createdAt: '2026-01-01T00:00:00Z' }, embed } } })
    const web = (thread) => (url) => (url.endsWith('.m3u8') ? new Response(PLAYLIST) : Response.json(thread))

    it('joins them into one file with the cover', async () => {
      const app = await press('save-video', LINK, web(post(video('a'))))
      assert.deepEqual(parts(app), [['https://cdn.example/a/0.ts', 'https://cdn.example/a/1.ts'], 'https://pic.example/a.jpg'])
      assert.deepEqual([tracks(app), names(app)], [[['video,audio', true]], ['A talk.mp4']])
    })

    it('is a file every player opens without the cover too', async () => {
      const download = ({ to, url }) => (url ? Promise.reject(new Error('ERR_NETWORK: no')) : { path: to, size: 1 })
      const app = await press('save-video', LINK, web(post(video('a'))), { handlers: { 'atomd.data.download': download } })
      assert.deepEqual(tracks(app), [['video,audio', false]])
      assert.equal(app.toasts[0], 'Saved “A talk”')
    })

    it('takes the one beside a quoted post, and says why there is none', async () => {
      const quote = { $type: 'app.bsky.embed.recordWithMedia#view', media: video('b'), record: { record: { embeds: [video('theirs')] } } }
      assert.deepEqual(names(await press('save-audio', LINK, web(post(quote, '')))), ['Video by @example.com.m4a'])
      const said = async (web) => (await press('save-video', LINK, web)).toasts[0]
      assert.equal(await said(web(post())), 'There is no video behind this link')
      assert.equal(await said(() => Response.json({ error: 'NotFound' }, { status: 400 })), 'The video was taken down')
      const hidden = post(video('a'))
      hidden.thread.post.author = { ...author, labels: [{ val: '!no-unauthenticated' }] }
      assert.equal(await said(web(hidden)), 'This video can only be watched signed in')
    })
  })

  describe('Loom', () => {
    const ID = '0123456789abcdef0123456789abcdef'
    const LINK = `https://www.loom.com/share/${ID}?sid=1`
    const page = (video, more) => new Response(`<script>window.__APOLLO_STATE__ = ${JSON.stringify({ ROOT_QUERY: { 'getVideo({})': video && { __ref: 'x' } }, ...(video?.name && { [`RegularUserVideo:${ID}`]: video }), ...more })};</script>`)
    const VIDEO = { name: 'A walk', defaultThumbnails: { static: 'https://pic.example/a.jpg' } }
    const web = (video = VIDEO, file = { url: 'https://luna.example/all.m3u8?s=1', part_credentials: { Policy: 'p', Signature: 's' } }, more) => (url) => {
      if (url.includes('/share/')) return page(video, more)
      if (url.endsWith('/raw-url')) return Response.json(file)
      if (url.endsWith('.vtt')) return new Response('WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.000\n<v Example>Hello.\n')
      if (url.startsWith('https://luna.example/all.m3u8')) return new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="a.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="a"\nv.m3u8')
      if (url.endsWith('.m3u8?Policy=p&Signature=s')) return new Response(PLAYLIST.replaceAll('.ts', url.includes('/a.') ? '.a.ts' : '.v.ts'))
    }

    it('joins the picture and the sound', async () => {
      const app = await press('save-video', LINK, web())
      const signed = (kind) => [0, 1].map((i) => `https://luna.example/${i}.${kind}.ts?Policy=p&Signature=s`)
      assert.deepEqual(parts(app), [signed('v'), signed('a'), 'https://pic.example/a.jpg'])
      const [{ tracks: [picture, sound] }] = app.of('atomd.media.write')
      assert.notEqual(picture.from, sound.from)
      assert.deepEqual(parts(await press('save-audio', LINK, web())), [signed('a')])
      assert.deepEqual(parts(await press('save-video', LINK, web(VIDEO, { url: 'https://luna.example/raw.mp4?s=1' }))), ['https://luna.example/raw.mp4?s=1', 'https://pic.example/a.jpg'])
    })

    it('writes down its own transcript', async () => {
      const app = await press('save-text', LINK, web(VIDEO, undefined, { 'VideoTranscriptDetails:1': { captions_source_url: 'https://cdn.example/a.vtt' } }))
      assert.deepEqual([parts(app), app.notes['Notes/A.md']], [[], `[this](${LINK})\n\nHello.\n`])
    })

    it('says why there is none', async () => {
      const said = async (...given) => (await press('save-video', LINK, web(...given))).toasts[0]
      assert.equal(await said({ ...VIDEO, download_enabled: false }), 'Its author turned off downloads')
      assert.equal(await said({ ...VIDEO, needs_password: true }), 'This video can only be watched signed in')
      assert.equal(await said({}), 'This video can only be watched signed in')
      assert.equal(await said(null), 'The video was taken down')
    })
  })

  describe('Kick', () => {
    const LINK = 'https://kick.com/example/clips/clip_01EXAMPLE000000?sort=view'
    const clip = { title: 'The last second', thumbnail_url: 'https://pic.example/a.png', video_url: 'https://cdn.example/playlist.m3u8', channel: { username: 'Example' } }
    const web = (url) => (url.endsWith('.m3u8') ? new Response(PLAYLIST) : Response.json({ clip }))

    it('joins them, and says why there is none', async () => {
      const app = await press('save-video', LINK, web)
      assert.deepEqual([parts(app)[0], names(app)], [['https://cdn.example/0.ts', 'https://cdn.example/1.ts'], ['The last second.mp4']])
      const said = async (status) => (await press('save-video', LINK, () => Response.json({}, { status }))).toasts[0]
      assert.equal(await said(404), 'The video was taken down')
      assert.equal(await said(403), 'The site refused; try again later')
    })
  })
})

describe('Twitch', () => {
  const LINK = 'https://www.twitch.tv/example/clip/ExampleClipSlug-1?filter=clips'
  const quality = (height) => ({ quality: String(height), sourceURL: `https://cdn.example/${height}.mp4` })
  const web = (clip) => () => Response.json({ data: { clip } })
  const CLIP = { title: 'The last second', thumbnailURL: 'https://pic.example/a.jpg', broadcaster: { displayName: 'Example' }, videoQualities: [360, 1080, 720].map(quality), playbackAccessToken: { signature: 'abc', value: '{"a":1}' } }

  it('takes a clip’s file with the token it is given for', async () => {
    const token = '?sig=abc&token=%7B%22a%22%3A1%7D'
    assert.deepEqual(downloads(await press('save-video', LINK, web(CLIP))), [`https://cdn.example/1080.mp4${token}`, 'https://pic.example/a.jpg'])
    assert.deepEqual(downloads(await press('save-audio', LINK, web(CLIP))), [`https://cdn.example/360.mp4${token}`])
  })

  it('says why there is none', async () => {
    const said = async (web) => (await press('save-video', LINK, web)).toasts[0]
    assert.equal(await said(web(null)), 'The video was taken down')
    assert.equal(await said(() => Response.json({ errors: [] })), 'The site refused; try again later')
  })
})

describe('sites with only their videos', () => {
  const PLAYLIST = '#EXTM3U\n#EXTINF:4,\n0.ts\n#EXT-X-ENDLIST'
  const status = (code) => new Response('', { status: code })
  /** What each address answers: the first whose beginning fits. */
  const web = (answers) => (url) => {
    const found = Object.entries(answers).find(([start]) => url.startsWith(start))?.[1]
    return found instanceof Response ? found.clone() : typeof found === 'string' ? new Response(found) : found && Response.json(found)
  }
  const files = (app) => app.of('atomd.data.download').map(({ url, parts }) => url ?? parts.map(({ url }) => url).join(' '))
  const saves = async (link, answers, wanted, command = 'save-video', more) => assert.deepEqual(files(await press(command, link, web(answers), more)), wanted)
  const says = async (link, answers, wanted, command = 'save-video', more) => assert.equal((await press(command, link, web(answers), more)).toasts[0], wanted)
  const GONE = 'The video was taken down'
  const NONE = 'There is no video behind this link'
  const LOGIN = 'This video can only be watched signed in'
  const CLOSED = 'Its author turned off downloads'

  describe('YouTube', () => {
    const LINK = 'https://www.youtube.com/watch?v=ExAmPlE_123&t=5'
    const API = 'https://www.youtube.com/youtubei/v1/player'
    const CODE = 'https://www.youtube.com/s/player/0a1b2c3d/'
    const captionTracks = [{ languageCode: 'de', baseUrl: 'https://www.youtube.com/api/timedtext?lang=de' }, { languageCode: 'en', kind: 'asr', baseUrl: 'https://www.youtube.com/api/timedtext?lang=heard' }, { languageCode: 'en-GB', baseUrl: 'https://www.youtube.com/api/timedtext?lang=en' }]
    const video = (more) => ({
      playabilityStatus: { status: 'OK' },
      videoDetails: { title: 'A', thumbnail: { thumbnails: [{ url: 'https://i.example/small.jpg' }, { url: 'https://i.example/big.jpg' }, { url: 'https://i.example/big.webp' }] } },
      streamingData: { hlsManifestUrl: 'https://hls.example/n/old1/a.m3u8', formats: [{ url: 'https://cdn.example/whole?n=old2&b=1' }] },
      ...more,
    })
    const refused = (status, reason) => ({ playabilityStatus: { status, reason } })
    const tags = (text) => `YT-EXT-XTAGS="${btoa(text).replaceAll('=', '')}"`
    const offered = (name, more) => `#EXT-X-STREAM-INF:BANDWIDTH=900,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",${more}\nhttps://hls.example/${name}.m3u8`
    /** What it is asked, and answers: `other` when it is asked as the app. */
    const site = (answer = video(), other = refused('LOGIN_REQUIRED', 'Sign in to confirm you’re not a bot'), more = {}) => {
      const rest = web({
        'https://www.youtube.com/embed/ExAmPlE_123': `<script>ytcfg.set({"PLAYER_JS_URL":"/s/player/0a1b2c3d/player_embed.vflset/en_US/base.js","INNERTUBE_CONTEXT":{"client":{"clientName":"WEB_EMBEDDED_PLAYER","visitorData":"v"}}});ytcfg.set({"WEB_PLAYER_CONTEXT_CONFIGS":{"A":{"encryptedHostFlags":"f"}}});</script>`,
        [CODE]: 'x={signatureTimestamp:20000};y=function(a){try{let b=(new g.aB(a,!0)).get("n");if(b)return b}catch(b){}}',
        'https://hls.example/n/new1/a.m3u8': ['#EXTM3U', offered('dubbed', tags('\n\x05acont\x12\x06dubbed')), offered('own', tags('\n\x05acont\x12\x08original')), offered('robot', tags('\n\x05acont\x12\x0bdubbed-auto'))].join('\n'),
        'https://hls.example/own.m3u8': PLAYLIST,
        ...more,
      })
      return (url, init) => (url.startsWith(API) ? Response.json(JSON.parse(init.body).context.client.clientName === 'VISIONOS' ? other : answer) : rest(url))
    }
    /** The page that turns the numbers. */
    const drawn = (numbers = ['new1', 'new2']) => ({ handlers: { 'atomd.web.render': ({ url }) => ({ url, ready: true, html: `<html><body>${JSON.stringify({ answer: numbers })}</body></html>` }) } })
    const save = async (site, wanted, command = 'save-video', page = drawn(), link = LINK) => assert.deepEqual(files(await press(command, link, site, page)), wanted)
    const refuses = async (site, wanted, page = drawn(), link = LINK) => assert.equal((await press('save-video', link, site, page)).toasts[0], wanted)

    it('takes the stream with the video’s own sound', async () => {
      for (const link of [LINK, 'https://m.youtube.com/watch?list=a&v=ExAmPlE_123', 'https://youtu.be/ExAmPlE_123?si=a', 'https://www.youtube.com/shorts/ExAmPlE_123', 'https://www.youtube.com/live/ExAmPlE_123']) await save(site(), ['https://hls.example/0.ts', 'https://i.example/big.jpg'], 'save-video', drawn(), link)
      await save(site(), ['https://hls.example/0.ts'], 'save-audio')
      await save(site(video(), undefined, { 'https://hls.example/own.m3u8': status(403) }), ['https://cdn.example/whole?n=new2&b=1', 'https://i.example/big.jpg'])
      // Its player changed.
      await refuses(site(), 'The site gave no address for this video', drawn([]))
    })

    it('takes the subtitles in the language spoken', async () => {
      const spoken = video({ captions: { playerCaptionsTracklistRenderer: { captionTracks } } })
      const line = (tStartMs, ...segs) => ({ tStartMs, dDurationMs: 900, segs: segs.map((utf8) => ({ utf8 })) })
      const events = [{ tStartMs: 0 }, line(1000, 'Good', '\n\u200bmorning.'), line(1000, 'Good morning.'), line(1900, '\n')]
      const app = await press('save-text', LINK, site(spoken, undefined, { 'https://www.youtube.com/api/timedtext?lang=en&fmt=json3': { events } }), drawn())
      assert.equal(app.notes['Notes/A.md'], `[this](${LINK})\n\nGood morning.\n`)
      // It gives none after all: the sound is written down.
      await save(site(spoken, undefined, { 'https://www.youtube.com/api/': '' }), ['https://hls.example/0.ts'], 'save-text')
    })

    it('asks as the app for what other sites may not show', async () => {
      const file = (name, mimeType, contentLength, more) => ({ url: `https://cdn.example/${name}`, mimeType, contentLength: String(contentLength), bitrate: contentLength, ...more })
      const adaptiveFormats = [
        file('2160', 'video/mp4; codecs="av01.0.12M.08"', 90_000_000, { width: 3840, height: 2160 }),
        file('1080', 'video/mp4; codecs="avc1.640028"', 25_000_000, { width: 1920, height: 1080 }),
        file('protected', 'video/mp4; codecs="avc1.640028"', 26_000_000, { width: 1920, height: 1080, drmFamilies: ['WIDEVINE'] }),
        file('opus', 'audio/webm; codecs="opus"', 4_000_000),
        file('dubbed', 'audio/mp4; codecs="mp4a.40.2"', 3_500_000, { audioTrack: { audioIsDefault: false } }),
        file('sound', 'audio/mp4; codecs="mp4a.40.2"', 3_000_000),
        file('small', 'audio/mp4; codecs="mp4a.40.5"', 1_000_000, { audioTrack: { audioIsDefault: true } }),
      ]
      const app = site(refused('UNPLAYABLE', 'Video unavailable'), video({ streamingData: { adaptiveFormats } }))
      const taken = await press('save-video', LINK, app, drawn())
      assert.deepEqual(files(taken), [Array(3).fill('https://cdn.example/1080').join(' '), 'https://cdn.example/sound', 'https://i.example/big.jpg'])
      assert.deepEqual(taken.of('atomd.data.download')[0].parts.map(({ range }) => range), [[0, 10_000_000], [10_000_000, 20_000_000], [20_000_000, 25_000_000]])
      await save(app, ['https://cdn.example/sound'], 'save-audio')
      await save(app, ['https://cdn.example/small'], 'save-text')
    })

    it('says why there is none', async () => {
      await refuses(site(refused('UNPLAYABLE', 'Video unavailable')), 'The site refused; try again later')
      await refuses(site(refused('UNPLAYABLE', 'Sorry, this content is age-restricted')), LOGIN)
      await refuses(site(refused('LOGIN_REQUIRED', 'This is a private video')), LOGIN)
      await refuses(site(refused('UNPLAYABLE', 'Join this channel to get access to members-only content')), 'A paid video or an episode can’t be saved')
      await refuses(site(refused('ERROR', 'Video unavailable')), GONE)
      await refuses(site(), NONE, drawn(), 'https://www.youtube.com/watch?list=ExAmPlE_123')
    })
  })

  it('Facebook', async () => {
    const link = 'https://www.facebook.com/example/videos/123/'
    const video = (id, files) => JSON.stringify({ videoDeliveryLegacyFields: { ...files, id } })
    const page = (videos, title = 'A') => `<title>${title}</title><meta property="og:description" content="Caf&#xe9; &amp; tea&#10;More" /><meta property="og:image" content="https://cdn.example/a.jpg?x=1&amp;y=2" /><script type="application/json" data-sjs>${videos.join('')}</script>`
    const both = { browser_native_hd_url: 'https://cdn.example/hd.mp4', browser_native_sd_url: 'https://cdn.example/sd.mp4' }
    const answers = { 'https://www.facebook.com/': page([video('999', { browser_native_hd_url: 'https://cdn.example/other.mp4' }), video('123', both)]) }
    for (const url of [link, 'https://m.facebook.com/watch/?v=123', 'https://www.facebook.com/reel/123', 'https://www.facebook.com/example/videos/a-talk/123/']) await saves(url, answers, ['https://cdn.example/hd.mp4', 'https://cdn.example/a.jpg?x=1&y=2'])
    await saves(link, answers, ['https://cdn.example/sd.mp4'], 'save-audio')
    const reel = await press('save-video', 'https://www.facebook.com/reel/123', web({ 'https://www.facebook.com/': page([video('123', both)], 'Facebook') }))
    assert.equal(reel.toasts.at(-1), 'Saved “Café & tea”')
    await says(link, { 'https://www.facebook.com/': page([video('999', both)]) }, LOGIN)
    await says('https://www.facebook.com/share/v/ExAmPlE/', answers, NONE)
  })

  it('Streamable', async () => {
    const link = 'https://streamable.com/abc123'
    const api = 'https://api.streamable.com/videos/abc123'
    await saves(link, { [api]: { title: 'A', files: { mp4: { url: 'https:https://cdn.example/a.mp4?s=1', width: 1280, height: 720 }, 'mp4-mobile': { url: '//cdn.example/b.mp4?s=1', width: 640, height: 360 }, original: {} } } }, ['https://cdn.example/a.mp4?s=1'])
    await says(link, { [api]: status(404) }, GONE)
  })

  it('Imgur', async () => {
    const api = 'https://api.imgur.com/post/v1'
    const video = (id, has_sound) => ({ id, type: 'video', ext: 'mp4', metadata: { has_sound } })
    const answers = { [`${api}/albums/ExAmPlE`]: { title: 'A', media: [video('aaaaaaa', true), { id: 'ccccccc', type: 'image', ext: 'jpeg' }, video('bbbbbbb', false)] }, [api]: status(404) }
    for (const path of ['a/ExAmPlE', 'gallery/some-words-ExAmPlE', 'ExAmPlE']) await saves(`https://imgur.com/${path}`, answers, ['https://i.imgur.com/aaaaaaa.mp4', 'https://i.imgur.com/aaaaaaah.jpg', 'https://i.imgur.com/bbbbbbb.mp4', 'https://i.imgur.com/bbbbbbbh.jpg'])
    await saves('https://imgur.com/a/ExAmPlE', answers, ['https://i.imgur.com/aaaaaaa.mp4'], 'save-audio')
    await says('https://imgur.com/a/zzzzzzz', answers, GONE)
    await says('https://imgur.com/a/ExAmPlE', { [api]: { media: [{ id: 'ccccccc', type: 'image', ext: 'jpeg' }] } }, NONE)
  })

  it('TED', async () => {
    const link = 'https://www.ted.com/talks/a_talk?language=en'
    const page = (more) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { videoData: { title: 'A talk', presenterDisplayName: 'Robin Miller', audioInternalLanguageCode: 'en', videoPlayerData: { resources: { hls: { stream: 'https://hls.example/a.m3u8' }, h264: [{ file: 'https://cdn.example/a.mp4' }] } } }, ...more } } })}</script>`
    const words = (language) => ({ transcriptData: { translation: { language: { internalLanguageCode: language }, paragraphs: [{ cues: [{ text: 'Good\nmorning.', time: 1000 }, { text: 'Bye.', time: 2000 }] }] } } })
    await saves(link, { 'https://www.ted.com/talks/a_talk': page(), 'https://hls.example/': PLAYLIST }, ['https://hls.example/0.ts'])
    await saves(link, { 'https://www.ted.com/talks/a_talk': page(), 'https://hls.example/': status(404) }, ['https://cdn.example/a.mp4'])
    const said = await press('save-text', link, web({ 'https://www.ted.com/': page(words('en')) }))
    assert.equal(said.notes['Notes/A.md'], `[this](${link})\n\nGood morning. Bye.\n`)
    // A translation isn't what is said.
    await saves(link, { 'https://www.ted.com/': page(words('de')), 'https://hls.example/': PLAYLIST }, ['https://hls.example/0.ts'], 'save-text')
    await says(link, { 'https://www.ted.com/': status(404) }, GONE)
  })

  it('PeerTube', async () => {
    const link = 'https://framatube.org/w/ExAmPlE123'
    const api = 'https://framatube.org/api/v1/videos/ExAmPlE123'
    const file = (id, more) => ({ resolution: { id }, size: id, fileUrl: `https://cdn.example/${id}.mp4`, ...more })
    const video = (files, more) => ({ [`${api}/captions`]: { data: [{ language: { id: 'de' }, captionPath: '/de.vtt' }, { language: { id: 'en' }, captionPath: '/en.vtt' }] }, 'https://framatube.org/en.vtt': 'WEBVTT\n\n00:01.000 --> 00:02.000\nHello.\n', [api]: { name: 'A', previewPath: '/a.jpg', language: { id: 'en' }, files: [], streamingPlaylists: [{ files }], ...more } })
    await saves(link, video([file(720), file(1080), file(240)]), ['https://cdn.example/1080.mp4', 'https://framatube.org/a.jpg'])
    const apart = [file(1080, { hasAudio: false }), file(0, { hasVideo: false, hasAudio: true })]
    await saves(link, video(apart), ['https://cdn.example/1080.mp4', 'https://cdn.example/0.mp4', 'https://framatube.org/a.jpg'])
    await saves(link, video(apart), ['https://cdn.example/0.mp4'], 'save-audio')
    assert.equal((await press('save-text', link, web(video([file(720)])))).notes['Notes/A.md'], `[this](${link})\n\nHello.\n`)
    await says(link, video([file(720, { hasAudio: false })]), 'This video has no sound', 'save-audio')
    await says(link, video([file(720)], { downloadEnabled: false }), CLOSED)
    await says(link, { [api]: status(403) }, LOGIN)
  })

  it('Odysee', async () => {
    const link = 'https://odysee.com/@Example:8/a-talk:e'
    const uri = 'lbry://@Example#8/a-talk#e'
    const value = { title: 'A talk', stream_type: 'video', source: { sd_hash: 'abcdef', media_type: 'video/mp4' }, thumbnail: { url: 'https://pic.example/a.webp' } }
    const api = 'https://api.na-backend.odysee.com/api/v1/proxy?m='
    const answers = (claim, playlist = PLAYLIST) => ({ [`${api}resolve`]: { result: { [uri]: claim } }, [`${api}get`]: { result: { streaming_url: 'https://player.example/v6/streams/1/abc.mp4' } }, 'https://player.example/v6/streams/1/abcdef/master.m3u8': playlist })
    await saves(link, answers({ value }), ['https://player.example/v6/streams/1/abcdef/0.ts'])
    await saves(link, answers({ value }, status(404)), ['https://player.example/v6/streams/1/abc.mp4'])
    await says(link, answers({ error: { name: 'NOT_FOUND' } }), GONE)
    await says(link, answers({ value: { ...value, stream_type: 'document' } }), NONE)
    for (const more of [{ fee: { amount: '1' } }, { tags: ['c:members-only'] }]) await says(link, answers({ value: { ...value, ...more } }), 'A paid video or an episode can’t be saved')
  })

  it('Rumble', async () => {
    const link = 'https://rumble.com/v1abcd-a-talk.html?e9s=1'
    const oembed = 'https://rumble.com/api/Media/oembed.json?url=https%3A%2F%2Frumble.com%2Fv1abcd-a-talk.html'
    const page = (ua) => `<script>x({"title":"No","u":{},"ua":${JSON.stringify(ua)},"i":"https:\\/\\/pic.example\\/a.jpg","title":"A \\"talk\\"","live":0})</script>`
    const answers = (ua) => ({ [oembed]: { html: '<iframe src="https://rumble.com/embed/v9xyz/">' }, 'https://rumble.com/embed/v9xyz/': page(ua), 'https://hls.example/': PLAYLIST })
    const mp4 = Object.fromEntries([360, 720].map((height) => [height, { url: `https://cdn.example/${height}.mp4`, meta: { size: height } }]))
    await saves(link, answers({ mp4 }), ['https://cdn.example/720.mp4', 'https://pic.example/a.jpg'])
    assert.deepEqual(names(await press('save-video', link, web(answers({ mp4 })))), ['A talk.mp4'])
    await saves(link, answers({ hls: { auto: { url: 'https://hls.example/a.m3u8' } } }), ['https://hls.example/0.ts', 'https://pic.example/a.jpg'])
    await says(link, { [oembed]: status(404) }, GONE)
  })

  it('Pinterest', async () => {
    const api = 'https://www.pinterest.com/resource/PinResource/get/?data=%7B%22options%22%3A%7B%22id%22%3A%22123%22'
    const list = (name) => ({ video_list: { V_HLSV4: { url: `https://cdn.example/${name}.m3u8`, height: 9 }, V_720P: { url: `https://cdn.example/${name}.mp4`, height: 1280, thumbnail: `https://pic.example/${name}.jpg` } } })
    const pin = (data) => ({ [api]: { resource_response: { data } }, 'https://pin.it/ExAmPlE': new Response(null, { status: 308, headers: { location: 'https://www.pinterest.com/pin/123/sent/' } }) })
    for (const link of ['https://www.pinterest.com/pin/some-words--123/', 'https://pin.it/ExAmPlE']) await saves(link, pin({ videos: list('a') }), ['https://cdn.example/a.mp4'])
    await saves('https://www.pinterest.com/pin/123/', pin({ story_pin_data: { pages: [{ blocks: [{ video: list('a') }] }, { blocks: [{ text: 'x' }, { video: list('b') }] }] } }), ['https://cdn.example/a.mp4', 'https://cdn.example/b.mp4'])
    await says('https://www.pinterest.com/pin/123/', pin({ videos: null }), NONE)
    await says('https://www.pinterest.com/pin/123/', { [api]: status(404) }, GONE)
  })

  it('Reddit', async () => {
    const link = 'https://www.reddit.com/r/example/comments/abc123/a_talk/'
    const escaped = (value) => JSON.stringify(value).replaceAll('"', '&quot;')
    const packaged = { playbackMp4s: { permutations: [480, 1080].map((width) => ({ source: { url: `https://cdn.example/${width}.mp4?a=1&b=2`, bitrateBps: width, dimensions: { width, height: width * 2 } } })) } }
    const page = (attributes) => ({ 'https://embed.reddit.com/r/example/comments/abc123/': `<h1 class="x">A &quot;talk&quot;</h1><shreddit-player src="https://hls.example/a.m3u8?f=1&amp;v=1" poster="https://pic.example/a.png" ${attributes}></shreddit-player>`, 'https://hls.example/': PLAYLIST })
    const whole = page(`packaged-media-json="${escaped(packaged).replaceAll('&b', '&amp;b')}"`)
    await saves(link, whole, ['https://cdn.example/1080.mp4?a=1&b=2', 'https://pic.example/a.png'])
    await saves(link, page(''), ['https://hls.example/0.ts', 'https://pic.example/a.png'])
    await saves(link, whole, ['https://hls.example/0.ts'], 'save-audio')
    await saves('https://v.redd.it/abc', { 'https://v.redd.it/abc/HLSPlaylist.m3u8': PLAYLIST }, ['https://v.redd.it/abc/0.ts'])
    await says(link, { 'https://embed.reddit.com/': '<h1>Words</h1>' }, NONE)
    // What its app shares.
    const drawn = (url) => ({ handlers: { 'atomd.web.render': () => ({ html: '', url }) } })
    await saves('https://www.reddit.com/r/example/s/ExAmPlE', whole, ['https://cdn.example/1080.mp4?a=1&b=2', 'https://pic.example/a.png'], 'save-video', drawn(`${link}?share_id=1`))
    await says('https://www.reddit.com/r/example/s/ExAmPlE', {}, 'The site refused; try again later', 'save-video', drawn('https://www.reddit.com/r/example/s/ExAmPlE'))
  })

  it('Tumblr', async () => {
    const answers = (post) => ({ 'https://example.tumblr.com/api/read/json?id=123': `var tumblr_api_read = ${JSON.stringify({ posts: [{ id: '123', slug: 'a-talk', ...post }] })};\n` })
    const player = '<video data-crt-options=\'{"hdUrl":"https:\\/\\/va.media.tumblr.com\\/tumblr_a_720.mp4"}\'><source src="https://va.media.tumblr.com/tumblr_a_480.mp4"></video>'
    for (const link of ['https://example.tumblr.com/post/123/a-talk', 'https://www.tumblr.com/example/123/a-talk']) await saves(link, answers({ 'video-player': player }), ['https://va.media.tumblr.com/tumblr_a_720.mp4'])
    await saves('https://www.tumblr.com/example/123', answers({ 'regular-body': '<video src="https://va.media.tumblr.com/1/2/a.mp4"></video><video src="https://va.media.tumblr.com/1/2/b.mp4"></video>' }), ['https://va.media.tumblr.com/1/2/a.mp4', 'https://va.media.tumblr.com/1/2/b.mp4'])
    await says('https://www.tumblr.com/example/123', answers({ 'regular-body': 'Words' }), NONE)
    await says('https://www.tumblr.com/example/123', { 'https://example.tumblr.com/': status(404) }, GONE)
  })

  it('the Internet Archive', async () => {
    const link = 'https://archive.org/details/example'
    const file = (name, format, size, original) => ({ name, format, size: String(size), height: '480', original })
    const item = (files, more) => ({ 'https://archive.org/metadata/example': { metadata: { title: 'A film' }, files, ...more } })
    const reels = [file('reel 10.mp4', 'h.264', 5), file('reel 2.ia.mp4', 'h.264 IA', 30, 'reel 2.mpg'), file('reel 2_512kb.mp4', '512Kb MPEG4', 20, 'reel 2.mpg'), file('a.png', 'PNG', 1)]
    await saves(link, item(reels), ['https://archive.org/download/example/reel%202.ia.mp4'])
    await saves(link, item(reels), ['https://archive.org/download/example/reel%202_512kb.mp4'], 'save-audio')
    await saves(`${link}/reel+10.mp4`.replace('+', '%20'), item(reels), ['https://archive.org/download/example/reel%2010.mp4'])
    await says(link, item([file('a.mp3', 'VBR MP3', 1)]), NONE)
    await says(link, item([], { is_dark: true }), GONE)
    await says(link, item(reels, { metadata: { 'access-restricted-item': 'true' } }), LOGIN)
  })
})

it('puts the videos of a clipped post where its links to them are', () => {
  const linked = (name) => `![](A.assets/${name}.jpg)\n\n[▶ Video](https://cdn.example/${name}.mp4?e=1)`
  const text = `---\nsource: https://v/1\n---\n\nWords\n\n${linked('a')}\n\n![](A.assets/p.jpg)\n\n${linked('b')}\n`
  assert.equal(placeOver(text, 'https://v/1', ['![](1.mp4)', '![](2.mp4)']), '---\nsource: https://v/1\n---\n\nWords\n\n![](1.mp4)\n\n![](A.assets/p.jpg)\n\n![](2.mp4)\n')
  // Not as many, or another note that only links the post.
  assert.equal(placeOver(text, 'https://v/1', ['![](1.mp4)']), null)
  assert.equal(placeOver(`https://v/1\n\n${linked('a')}\n`, 'https://v/1', ['![](1.mp4)']), null)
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
