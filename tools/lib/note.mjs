// A clip as text: what a snapshot holds and `try` prints.

const FIELDS = ['title', 'author', 'published', 'description', 'site', 'url', 'tags', 'image']

export function noteText(clip) {
  if (!clip) return 'read by: none\n'
  if (clip.reason) return `reason: ${clip.reason}\n`
  const fields = FIELDS.filter((name) => clip[name]?.length).map((name) => `${name}: ${name === 'tags' ? clip.tags.join(', ') : clip[name]}`)
  return `---\n${fields.join('\n')}\n---\n\n${clip.markdown}\n`
}
