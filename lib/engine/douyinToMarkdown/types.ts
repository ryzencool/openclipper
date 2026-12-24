export type DouyinMetadata = {
  author: string
  description: string
  // Ordered slides of an image post (图文 / 图集); empty for a video.
  images: DouyinImage[]
  // 'images' = image post: `videoUrl` is empty (its play_addr is only the background music).
  kind: 'images' | 'video'
  publishTime: string
  sourceUrl: string
  thumbnailUrl?: string
  title: string
  videoUrl: string
}

// One slide of an image post. A live photo / animated slide also carries a short video.
export type DouyinImage = {
  height?: number
  url: string
  videoUrl?: string
  width?: number
}
