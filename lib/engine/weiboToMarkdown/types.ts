export type WeiboVideo = {
  cover?: string
  url: string
}

export type WeiboMetadata = {
  author: string
  publishTime: string
  region: string
  source: string
  sourceUrl: string
  title: string
}

export type WeiboParseResult = {
  contentHtml: string
  imageUrls: string[]
  metadata: WeiboMetadata
  video?: WeiboVideo
}
