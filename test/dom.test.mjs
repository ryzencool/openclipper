// lib/dom.ts against cheerio, whose behaviour the engine's parsers were written
// for. cheerio is only here: it would be half of every script.
import './browser.mjs'
import assert from 'node:assert/strict'
import { it } from 'node:test'
import * as cheerio from 'cheerio'
import { load } from '../lib/dom.ts'

const HTML = `
<div id="page" class="a b">
  <h1>Title <em>one</em></h1>
  <p class="x" data-n="1">First &amp; <b>bold</b><br>line</p>
  <p class="x y">Second</p>
  <ul><li>1</li><li class="on">2<ul><li>2.1</li></ul></li><li>3</li></ul>
  <img src="/a.png" alt="&quot;A&quot; &lt; B"><hr>
  <pre>  kept
  as is</pre>
  <span></span>
</div>`

/** Run on both; what each returns has to be the same. */
function same(name, run, html = HTML, options = {}) {
  it(name, () => {
    const ours = load(html, options)
    const theirs = cheerio.load(html, null, !options.fragment)
    assert.deepEqual(run(ours), run(theirs))
  })
}

same('find, text and html', ($) => [$('p').text(), $('h1').html(), $('.x b').text(), $('#page').find('li').length, $('.none').html()])
same('first, last, children, contents', ($) => [$('p').first().text(), $('p').last().text(), $('ul').first().children().length, $('p').first().contents().length, $('#page').children('p').length])
same('parent, closest, next, nextAll, prev', ($) => [
  $('b').parent().attr('class'),
  $('.on li').closest('.on').length,
  $('h1').next().attr('data-n'),
  $('h1').nextAll('p').length,
  $('ul').first().prev().text(),
  $('b').closest('table').length,
])
same('is and add', ($) => [$('p').is('.y'), $('h1').is('p'), $('h1').add($('p')).length])
same('attributes', ($) => {
  const $img = $('img')
  $img.attr('src', 'https://example.com/a.png?x=1&y=2').attr('title', 'a "b" <c>').removeAttr('alt')
  return [$img.attr('src'), $img.attr('alt'), { ...$img.attr() }, $.html($img).length]
})
same('changing the page', ($) => {
  $('b').replaceWith('<i>in</i><i>between</i>')
  $('.y').before('<p>before</p>').after('after &lt;')
  $('ul').first().append('<li>4</li>')
  $('hr').remove()
  $('span').text('<not html>')
  $('h1').html('Title <u>two</u>')
  return $('#page').html()
})
same('each stops at false', ($) => {
  const seen = []
  $('li').each((index, element) => {
    seen.push($(element).attr('class') ?? index)
    return index < 1
  })
  return seen
})
same('clone leaves the original', ($) => {
  const copy = $('#page').clone()
  copy.find('p').remove()
  return [copy.find('p').length, $('p').length]
})
same('a fragment stays what it is', ($) => $.html(), '<p>one<p>two<td>cell</td><!-- note --> tail', { fragment: true })
same('entities and void elements', ($) => $.html(), '<p>a&nbsp;b &copy; "q" \'s\' &lt;tag&gt;</p><br><input disabled value="1">', { fragment: true })
