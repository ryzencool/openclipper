export type WechatArticleMetadata = {
  author: string
  publishTime: string
  sourceUrl: string
  title: string
}

export type WechatCodeBlock = {
  code: string
  lang: string
}

export type WechatArticleParseResult = {
  codeBlocks: WechatCodeBlock[]
  contentHtml: string
  imageUrls: string[]
  metadata: WechatArticleMetadata
}
