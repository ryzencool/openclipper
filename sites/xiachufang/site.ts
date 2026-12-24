// 下厨房 recipes: the cover, the description, 用料 as a list, 做法 as numbered
// steps with their pictures, and 小贴士; from the computer page (`.recipe-show`),
// else the phone page (`.recipe-ingredient`, `.recipe-steps`), else its JSON-LD.
import { image, settle, summary } from '../../lib/body.ts'
import type { Site } from '../../lib/site.ts'
import { absolute, beijing, getPage, ldJson, meta, onHost, parse, text } from '../../lib/article.ts'

const RECIPE = /^\/recipe\/(\d+)/

function idOf(url: string): string {
  try {
    return RECIPE.exec(new URL(url).pathname)?.[1] ?? ''
  } catch {
    return ''
  }
}

function src(img: Element | null | undefined, base: string): string {
  if (!img) return ''
  const value = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || ''
  return value && !value.startsWith('data:') ? absolute(value, base) : ''
}

type Recipe = { title: string; author: string; published: string; cover: string; desc: string; ings: string[]; steps: { text: string; img: string }[]; tip: string }

function fromPage(doc: Document, base: string): Recipe | null {
  const ings = Array.from(doc.querySelectorAll('.ings tr, .recipe-ingredient .ing-line, .recipe-ingredient tr'))
    .map((row) => {
      const name = text(row.querySelector('.name, .ing-name, td:first-child'))
      const unit = text(row.querySelector('.unit, .ing-amount, td:last-child'))
      return [name, unit !== name ? unit : ''].filter(Boolean).join(' ')
    })
    .filter(Boolean)
  const steps = Array.from(doc.querySelectorAll('.steps ol > li, .recipe-steps .step'))
    .map((li) => ({ text: text(li.querySelector('.text, p') ?? li).replace(/^\d+[.、．]\s*/, ''), img: src(li.querySelector('img'), base) }))
    .filter((s) => s.text || s.img)
  if (!ings.length && !steps.length) return null
  const ld = ldJson(doc).find((item) => item['@type'] === 'Recipe') ?? {}
  return {
    title: text(doc.querySelector('h1.page-title, h1.recipe-name, h1')) || ld.name || '',
    author: text(doc.querySelector('.author .name, .author a, .recipe-author .name, .author-name')) || ld.author?.name || '',
    published: ld.datePublished || '',
    cover: src(doc.querySelector('.recipe-show .cover img, .recipe-cover img, .cover img'), base) || ld.image || '',
    desc: text(doc.querySelector('.recipe-show .desc, .recipe-desc, .desc')) || ld.description || '',
    ings,
    steps,
    tip: text(doc.querySelector('.tip, .recipe-tip')),
  }
}

function fromLd(doc: Document): Recipe | null {
  const ld = ldJson(doc).find((item) => item['@type'] === 'Recipe')
  if (!ld?.name) return null
  const instructions = Array.isArray(ld.recipeInstructions)
    ? ld.recipeInstructions.map((s: any) => (typeof s === 'string' ? s : s?.text ?? ''))
    : String(ld.recipeInstructions ?? '').split(/\s+(?=\d+\.)/)
  return {
    title: ld.name,
    author: ld.author?.name ?? '',
    published: ld.datePublished ?? '',
    cover: typeof ld.image === 'string' ? ld.image : '',
    desc: ld.description ?? '',
    ings: (ld.recipeIngredient ?? []).map(String),
    steps: instructions.map((t: string) => ({ text: t.replace(/^(\d+\.)+\s*/, '').trim(), img: '' })).filter((s: { text: string }) => s.text),
    tip: '',
  }
}

function markdownOf(recipe: Recipe): string {
  const parts: string[] = []
  if (recipe.cover) parts.push(image(recipe.cover, recipe.title))
  if (recipe.desc) parts.push(recipe.desc)
  if (recipe.ings.length) parts.push('## 用料', recipe.ings.map((i) => `- ${i}`).join('\n'))
  if (recipe.steps.length) {
    parts.push('## 做法')
    recipe.steps.forEach((step, i) => {
      parts.push(`${i + 1}. ${step.text}`)
      if (step.img) parts.push(image(step.img))
    })
  }
  if (recipe.tip) parts.push('## 小贴士', recipe.tip)
  return settle(parts.join('\n\n'))
}

export default {
  matches: (url) => onHost(url, 'xiachufang.com') && Boolean(idOf(url)),
  async read(ctx) {
    const id = idOf(ctx.url)
    if (!id) return null
    const url = `https://www.xiachufang.com/recipe/${id}/`
    let html = ''
    const page = await getPage(ctx, url, { desktop: true, headers: { Referer: 'https://www.xiachufang.com/' } })
    if (page && page.status < 400 && !/humancheck/.test(page.url)) html = page.html
    if (!html) {
      // A "滑动验证" check instead of the recipe: the phone page in a web view.
      const drawn = await ctx.render(`https://m.xiachufang.com/recipe/${id}/`, {
        userAgent: 'mobile',
        waitFor: "!!document.querySelector('.recipe-steps, .steps, .recipe-ingredient')",
        timeout: 15_000,
      })
      if (drawn && !/humancheck/.test(drawn.url)) html = drawn.html
    }
    if (!html) return null
    const doc = parse(html)
    const recipe = fromPage(doc, url) ?? fromLd(doc)
    if (!recipe?.title) return null
    const markdown = markdownOf(recipe)
    if (!markdown) return null
    return {
      title: recipe.title,
      author: recipe.author,
      published: beijing(recipe.published),
      description: recipe.desc ? summary(recipe.desc) : summary(markdown) || meta(doc, 'description'),
      site: '下厨房',
      url,
      markdown,
    }
  },
} satisfies Site
