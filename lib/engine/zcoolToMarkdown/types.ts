export type ZcoolLink = {
  canonicalUrl: string
  id: string
  kind: 'article' | 'work'
}

export type ZcoolMetadata = {
  author: string
  category: string
  publishTime: string
  sourceUrl: string
  tags: string[]
  title: string
}

type ZcoolMediaType = 'image' | 'video'

export type ZcoolMediaRef = {
  type: ZcoolMediaType
  url: string
}

export type ZcoolParseResult = {
  contentHtml: string
  media: ZcoolMediaRef[]
  metadata: ZcoolMetadata
  text: string
}
