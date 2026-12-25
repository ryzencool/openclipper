/**
 * Where a short link leads, followed by hand until an address `wanted` knows,
 * so that the page itself is asked for only once, by who reads it. Null when it
 * leads to none.
 */
export async function follow(url: string, wanted: RegExp, fetch: (input: string, init?: RequestInit) => Promise<Response>, headers: Record<string, string>): Promise<string | null> {
  for (let hop = 0; hop < 5; hop++) {
    if (wanted.test(url)) return url
    const response = await fetch(url, { headers, redirect: 'manual' })
    const next = response.headers.get('location')
    await response.body?.cancel().catch(() => undefined)
    // Some networks follow it all the same.
    if (!next) return wanted.test(response.url) ? response.url : null
    url = new URL(next, url).toString()
  }
  return null
}
