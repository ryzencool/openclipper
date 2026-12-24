export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** `fetcher`, given up after `timeoutMs`. */
export async function fetchWithTimeout(fetcher: FetchLike, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetcher(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}
