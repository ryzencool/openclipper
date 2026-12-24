// What `app/` uses of the engine the plugin's own code runs in.
declare module 'nsh' {
  export const host: {
    readonly params: { locale?: string }
    on<T>(name: string, listener: (data: T) => void): () => void
    /** Rejects after 30 seconds unless `timeout` says otherwise; 0 waits as long as it takes. */
    call<T = null>(name: string, data?: unknown, options?: { timeout?: number }): Promise<T>
    post(name: string, data?: unknown): void
  }
}

/** The plugin's own folder. */
declare module 'fs/promises' {
  export function readdir(path: string): Promise<string[]>
  export function unlink(path: string): Promise<void>
}
