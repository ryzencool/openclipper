export type ZhihuVideo = {
  cover?: string
  url: string
}

export type ZhihuMetadata = {
  author: string
  publishTime: string
  sourceUrl: string
  title: string
}

export type ZhihuParseResult = {
  contentHtml: string
  imageUrls: string[]
  metadata: ZhihuMetadata
  video?: ZhihuVideo
}
