import { decodeBasicHtmlEntities } from '../htmlEntities.ts'

// Bilibili video descriptions come back HTML-escaped (`&amp;`, `&#39;`), and a
// video uploaded without a description reports the placeholder "-" (the
// site's own "no description" marker). Decode the text and drop the
// placeholder so the note body is empty instead of a lone "-".
export function cleanBilibiliVideoDescription(description: string | undefined): string {
  const decoded = decodeBasicHtmlEntities(description ?? '')
  return /^\s*-\s*$/.test(decoded) ? '' : decoded
}
