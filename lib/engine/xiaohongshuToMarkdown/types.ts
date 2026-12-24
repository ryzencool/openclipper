export type XiaohongshuMetadata = {
  author: string
  publishTime: string
  sourceUrl: string
  title: string
}

type XiaohongshuMediaType = 'audio' | 'image' | 'video'

export type XiaohongshuMediaRef = {
  durationSeconds?: number
  type: XiaohongshuMediaType
  url: string
}

export type XiaohongshuParseResult = {
  contentHtml: string
  media: XiaohongshuMediaRef[]
  metadata: XiaohongshuMetadata
  text: string
}
