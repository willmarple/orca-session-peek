// Runs Orca's own CLI from the worker, for what the plugin host API does not offer: full-text
// search (`orca search`), tab names (`orca terminal list`), chat agents (`orca agent ...`, see
// src/chat.ts) and showing this plugin's panel (`orca plugin open`).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

export const PLUGIN_KEY = 'local.session-peek'
export const PANEL_ID = 'peek'

export type CliOptions = { timeoutMs?: number }
export type CliRunner = (args: readonly string[], options?: CliOptions) => Promise<string>

const CANDIDATES = [
  process.env.ORCA_CLI,
  '/Applications/Orca.app/Contents/Resources/bin/orca',
  `${process.env.HOME ?? ''}/Applications/Orca.app/Contents/Resources/bin/orca`
]

function orcaBinary(): string {
  for (const path of CANDIDATES) if (path && existsSync(path)) return path
  return 'orca' // fall back to PATH
}

const TIMEOUT_MS = 15_000

// execFile passes args straight to the process: no shell, so nothing in them is interpreted.
const defaultRunner: CliRunner = (args, options) =>
  new Promise((resolve, reject) => {
    const timeout = options?.timeoutMs ?? TIMEOUT_MS
    execFile(orcaBinary(), args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      // Stdout from a killed or overflowing run is truncated: never hand it on.
      if (error?.killed) return reject(new Error(`orca ${args[0]} timed out after ${timeout / 1000}s`))
      if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return reject(new Error(`orca ${args[0]} printed too much output`))
      // `--json` commands print an error envelope on stdout with a non-zero exit; let the caller read it.
      if (error && !stdout) return reject(new Error(stderr.trim() || error.message))
      resolve(stdout)
    })
  })

type Envelope<T> = { ok: boolean; result?: T; error?: { message?: string } }

/** Parses a `--json` envelope; throws a readable error for non-JSON output or `ok: false`. */
export function parseEnvelope<T>(out: string, what: string): T | undefined {
  let parsed: Envelope<T>
  try {
    parsed = JSON.parse(out) as Envelope<T>
  } catch {
    throw new Error(`orca ${what} returned non-JSON output: ${out.slice(0, 200)}`)
  }
  if (!parsed.ok) throw new Error(parsed.error?.message ?? `orca ${what} failed`)
  return parsed.result
}

let runner: CliRunner = defaultRunner

/** Tests swap the runner; pass nothing to restore the real one. */
export function setCliRunner(next?: CliRunner): void {
  runner = next ?? defaultRunner
}

export function runCli(args: readonly string[], options?: CliOptions): Promise<string> {
  return runner(args, options)
}

export type SearchHit = {
  sessionId: string
  agent: string
  title: string
  cwd?: string
  branch?: string | null
  updatedAt?: string
  evidence?: { snippet?: string }
}

/** `orca search <query> --json`; throws with Orca's message when the search fails. */
export async function fullTextSearch(query: string, limit = 50): Promise<SearchHit[]> {
  // `--query=` keeps a query that starts with "-" from being read as a flag.
  const out = await runCli(['search', `--query=${query}`, '--limit', String(limit), '--json'])
  return parseEnvelope<{ hits?: SearchHit[] }>(out, 'search')?.hits ?? []
}

/** `orca plugin open <key> --panel <id>`: shows the panel in the right sidebar. */
export async function showPanel(): Promise<void> {
  const out = await runCli(['plugin', 'open', PLUGIN_KEY, '--panel', PANEL_ID, '--json'])
  parseEnvelope(out, 'plugin open')
}

/**
 * Terminal id -> the tab title the person set ("DESK", "API"). The plugin host API reports only
 * pane titles; `orca terminal list --include-visual-layouts` carries the tab names, keyed by the
 * same terminal handles. Every pane of a split tab gets the tab's name. Throws when the CLI fails.
 */
export async function tabTitles(): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  const out = await runCli(['terminal', 'list', '--json', '--include-visual-layouts'])
  const result = parseEnvelope<{ visualLayouts?: unknown }>(out, 'terminal list')
  const handles = (node: unknown, into: string[]): string[] => {
    if (Array.isArray(node)) node.forEach((n) => handles(n, into))
    else if (node && typeof node === 'object') {
      const obj = node as Record<string, unknown>
      if (typeof obj.handle === 'string') into.push(obj.handle)
      for (const value of Object.values(obj)) if (value && typeof value === 'object') handles(value, into)
    }
    return into
  }
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    const obj = node as Record<string, unknown>
    // A tab: has its own title and the panes under it.
    if (typeof obj.tabId === 'string' && typeof obj.title === 'string' && 'panes' in obj) {
      for (const handle of handles(obj.panes, [])) titles.set(handle, obj.title)
      return
    }
    for (const value of Object.values(obj)) walk(value)
  }
  walk(result?.visualLayouts)
  return titles
}
