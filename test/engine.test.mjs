// The shared parsing code, part by part. Whole pages are tested with each site.
import './browser.mjs'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { settle, shortTitle, summary, tag, topics, untopic } from '../lib/body.ts'
import { beijing, toMarkdown } from '../lib/article.ts'
import { jsonAfter } from '../lib/json.ts'
import { isBilibiliUrl, normalizeBilibiliUrl } from '../lib/engine/bilibiliToMarkdown/url.ts'
import { detectCaptureBlock } from '../lib/engine/captureBlockSignals.ts'
import { isWechatArticleUrl } from '../lib/engine/wechatArticleToMarkdown/url.ts'
import { extractWeiboArticleId, extractWeiboId, extractWeiboVideoFid } from '../lib/engine/weiboToMarkdown/url.ts'
import { toXiaohongshuExploreUrl, xiaohongshuNonNotePageKind } from '../lib/engine/xiaohongshuToMarkdown/url.ts'
import { parseZcoolLink } from '../lib/engine/zcoolToMarkdown/url.ts'

describe('HTML as Markdown', () => {
  const md = (html) => toMarkdown(html, 'https://example.com/a/')

  it('makes tables without heading cells into Markdown tables', () => {
    const rows = '<table><tbody><tr><td><p>现象</p></td><td><p>方案</p></td></tr><tr><td><p>太慢</p></td><td><p>加大</p><p>再看|看</p></td></tr><tr><td>停</td></tr></tbody></table>'
    assert.equal(md(rows), '| 现象 | 方案 |\n| --- | --- |\n| 太慢 | 加大 再看\\|看 |\n| 停 |  |')
  })

  it('unwraps tables that only lay the page out', () => {
    const text = md('<table><tbody><tr><td><p>导语</p><table><tbody><tr><td><p>目标</p></td></tr></tbody></table><p>正文</p></td></tr></tbody></table>')
    assert.deepEqual(text.split(/\n+/), ['导语', '目标', '正文'])
  })

  it('finds a lazy picture and makes links whole', () => {
    assert.equal(md('<p><a href="b">b</a> <a href="javascript:void(0)">c</a></p><img src="data:image/gif;base64,R0" data-src="//img.example.com/a.png">'), '[b](https://example.com/a/b) c\n\n![](https://img.example.com/a.png)')
  })

  it('keeps code as it is', () => {
    assert.equal(md('<pre><code class="language-js">if (a &lt; b) {\n  go()\n}</code></pre>'), '```js\nif (a < b) {\n  go()\n}\n```')
  })

  it('has one link for a card that wraps paragraphs', () => {
    assert.match(md('<a href="https://example.com/card"><p>标题</p><p>说明</p></a>'), /^\[标题[^\n]*说明\]\(https:\/\/example\.com\/card\)$/)
  })
})

describe('settling a body', () => {
  const body = ['第一段讲风从哪里来，讲得很长，长到足够算作正文的一段话。', '第二段讲风到哪里去，同样讲得很长，也足够算作正文的一段话。', '第三段讲人们拿风来做什么，磨面、抽水，还有发电。']

  it('drops the follow and share lines at the end', () => {
    assert.equal(settle([...body, '点击下方名片关注我们，第一时间获取更新', '点赞、在看、转发就是最大的支持！'].join('\n\n')), body.join('\n\n'))
  })

  it('leaves such words in the text alone', () => {
    const text = [...body, '有人问怎样让更多的人关注风，她说先去山上住一个冬天，再回来写一篇长文章。'].join('\n\n')
    assert.equal(settle(text), text)
  })

  it('puts a picture out of its heading and follows a redirect link', () => {
    assert.equal(settle('## 标题![](https://example.com/a.png)\n\n见 [这里](https://link.zhihu.com/?target=https%3A//example.com/b)'), '## 标题\n\n![](https://example.com/a.png)\n\n见 [这里](https://example.com/b)')
  })
})

it('names, summaries and tags', () => {
  assert.equal(shortTitle('今天去看了风车。回来的路上下了雨，'.repeat(3)), '今天去看了风车。')
  assert.equal(shortTitle('短标题'), '短标题')
  assert.equal(summary('## 题\n\n**粗** \\[笑\\] [字](https://example.com) ![](a.png)'), '题 粗 [笑] 字')
  assert.equal([...summary('风'.repeat(200))].length, 161)
  assert.equal(tag(' #两个 词 '), '两个_词')
  assert.equal(tag('2026'), '')
})

it('topics', () => {
  const post = '#风车##修理#\n今天 #风车# 转了\n## 小标题'
  assert.deepEqual(topics(post), ['风车', '修理'])
  assert.equal(untopic(post), '今天 风车 转了\n## 小标题')
})

it('times in Beijing', () => {
  assert.equal(beijing(1767323045), '2026-01-02 11:04')
  assert.equal(beijing('1767323045000'), '2026-01-02 11:04')
  assert.equal(beijing('2026-01-02T03:04:05Z'), '2026-01-02 11:04')
  assert.equal(beijing('2026-01-02 11:04:05'), '2026-01-02 11:04')
  assert.equal(beijing(''), '')
})

it('JSON in a page', () => {
  assert.deepEqual(jsonAfter('<script>window.S = {"a":"}\\"{","b":[1,{"c":undefined}]};more()', /window\.S\s*=/), { a: '}"{', b: [1, { c: null }] })
  assert.equal(jsonAfter('window.S = go()', 'window.S'), null)
})

describe('checks instead of a page', () => {
  it('are told from pages', () => {
    assert.equal(detectCaptureBlock({ html: '<body>系统检测到您的网络环境存在异常</body>' }).reason, 'environment-anomaly')
    assert.equal(detectCaptureBlock({ html: '<body>访问过于频繁，请稍后再试</body>' }).reason, 'rate-limited')
    assert.equal(detectCaptureBlock({ html: '<script>window._cf_chl_opt={}</script>' }).reason, 'cloudflare-challenge')
  })

  it('are not seen in a sign-in form or an ordinary text', () => {
    for (const html of ['<div>请输入验证码</div>', '<article>We put our blog behind Cloudflare.</article>', '']) assert.equal(detectCaptureBlock({ html }).blocked, false)
  })
})

describe('links', () => {
  it('哔哩哔哩', () => {
    for (const url of ['https://www.bilibili.com/video/BV1xx411c7mD', 'https://b23.tv/abcdef', 'https://www.bilibili.com/zh-CN/video/BV1xx411c7mD', 'https://t.bilibili.com/1']) assert.ok(isBilibiliUrl(url), url)
    for (const url of ['https://www.bilibili.com/', 'https://space.bilibili.com/123']) assert.ok(!isBilibiliUrl(url), url)
    assert.equal(normalizeBilibiliUrl('https://www.bilibili.com/zh-Hans/video/BV1xx411c7mD/?share_source=copy_web&p=2'), 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2')
  })

  it('微信', () => {
    assert.ok(isWechatArticleUrl('https://mp.weixin.qq.com/s/EXAMPLEARTICLEID00'))
    assert.ok(isWechatArticleUrl('https://mp.weixin.qq.com/s?__biz=EXAMPLE&mid=1&idx=1&sn=a'))
    assert.ok(!isWechatArticleUrl('https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=EXAMPLE'))
  })

  it('微博', () => {
    assert.equal(extractWeiboId('https://weibo.com/1000000001/ExampleA1?refer=1'), 'ExampleA1')
    assert.equal(extractWeiboArticleId('https://weibo.com/ttarticle/p/show?id=2309400000000000000001'), '2309400000000000000001')
    assert.equal(extractWeiboVideoFid('https://video.weibo.com/show?fid=1034:5000000000000003'), '1034:5000000000000003')
    assert.equal(extractWeiboId('https://weibo.com/u/1000000001'), null)
  })

  it('小红书', () => {
    const id = '000000000000000000000001'
    const page = (path) => xiaohongshuNonNotePageKind(`https://www.xiaohongshu.com/${path}`)
    assert.equal(page(`explore/${id}`), null)
    assert.equal(page(`user/profile/${id}`), 'user profile')
    assert.equal(page(`topic/normal/${id}`), 'topic')
    assert.equal(page('search_result?keyword=x'), 'search')
    assert.equal(toXiaohongshuExploreUrl(`https://www.xiaohongshu.com/search_result/${id}?xsec_token=T`), `https://www.xiaohongshu.com/explore/${id}?xsec_token=T`)
  })

  it('站酷', () => {
    assert.equal(parseZcoolLink('https://m.zcool.com.cn/work/ZMTAwMDAwMDE=.html?a=1')?.canonicalUrl, 'https://www.zcool.com.cn/work/ZMTAwMDAwMDE=.html')
    assert.equal(parseZcoolLink('https://www.zcool.com.cn/u/1'), null)
  })
})
