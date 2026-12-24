// 5xx and the 4xx worth asking again (request timeout, too early, rate limit).
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])

/** Whether the network or the server failed for a moment, which asking again can mend. */
function isTransientError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const { status } = error as { status?: unknown }
  if (typeof status === 'number') return RETRYABLE_STATUS.has(status)
  return error.name === 'TypeError' || error.name === 'AbortError'
}

/** Runs `task`, and once more after `delayMs` when it failed in a way that passes. */
export async function retryOnce<T>(task: () => Promise<T>, delayMs: number): Promise<T> {
  try {
    return await task()
  } catch (error) {
    if (!isTransientError(error)) throw error
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    return await task()
  }
}
