// The few Node built-ins the worker uses. The plugin ships no node_modules, so no @types/node.
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; maxBuffer?: number },
    callback: (
      error: (Error & { code?: unknown; killed?: boolean }) | null,
      stdout: string,
      stderr: string
    ) => void
  ): unknown
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean
}

declare const process: { env: Record<string, string | undefined> }
