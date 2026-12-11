// Runs Orca's own CLI from the worker. Used for two things the host API does not offer:
// full-text session search (`orca search`) and showing this plugin's panel (`orca plugin open`).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

export const PLUGIN_KEY = 'local.session-peek'
export const PANEL_ID = 'peek'

export type CliRunner = (args: readonly string[]) => Promise<string>

const CANDIDATES = [
  process.env.ORCA_CLI,
  '/Applications/Orca.app/Contents/Resources/bin/orca',
  `${process.env.HOME ?? ''}/Applications/Orca.app/Contents/Resources/bin/orca`
]

function orcaBinary(): string {
  for (const path of CANDIDATES) if (path && existsSync(path)) return path
  return 'orca' // fall back to PATH
}

const defaultRunner: CliRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile(orcaBinary(), args, { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      // `--json` commands print an error envelope on stdout with a non-zero exit; let the caller read it.
      if (error && !stdout) reject(new Error(stderr.trim() || error.message))
      else resolve(stdout)
    })
  })

let runner: CliRunner = defaultRunner

/** Tests swap the runner; pass nothing to restore the real one. */
export function setCliRunner(next?: CliRunner): void {
  runner = next ?? defaultRunner
}

export function runCli(args: readonly string[]): Promise<string> {
  return runner(args)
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
  const out = await runCli(['search', '--query', query, '--limit', String(limit), '--json'])
  const parsed = JSON.parse(out) as {
    ok: boolean
    result?: { hits?: SearchHit[] }
    error?: { message?: string }
  }
  if (!parsed.ok) throw new Error(parsed.error?.message ?? 'orca search failed')
  return parsed.result?.hits ?? []
}

/** `orca plugin open <key> --panel <id>`: shows the panel in the right sidebar. */
export async function showPanel(): Promise<void> {
  const out = await runCli(['plugin', 'open', PLUGIN_KEY, '--panel', PANEL_ID, '--json'])
  const parsed = JSON.parse(out) as { ok: boolean; error?: { message?: string } }
  if (!parsed.ok) throw new Error(parsed.error?.message ?? 'orca plugin open failed')
}
