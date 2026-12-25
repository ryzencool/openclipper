// What the reader and the saver of YouTube's videos both go by.

export const YOUTUBE = 'https://www.youtube.com'
/** A link to one video, and its name. */
export const ID = /^https:\/\/(?:(?:[^/?#]+\.)?youtube\.com\/(?:watch\/?\?(?:[^#]*&)?v=|(?:shorts|live|embed)\/)|(?:www\.)?youtu\.be\/)([\w-]{11})(?![\w-])/i
/** Only Safari is given a stream made of plain pieces. */
export const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15'
