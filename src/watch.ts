// Reads a terminal after a prompt until its agent stops working, reporting each read.
// Pure apart from what it is given, so tests drive it with a fake clock.

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

export type WatchUpdate = {
  lines: string[]
  state: AgentState | 'gone' | null
  /** running: still reading; idle: the agent finished or needs a person; timeout; gone: terminal left. */
  phase: 'running' | 'idle' | 'timeout' | 'gone'
}

export type WatchDeps = {
  readState: () => Promise<AgentState | 'gone' | null>
  readLines: () => Promise<string[]>
  report: (update: WatchUpdate) => void
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** Stops the loop early (a newer prompt to the same terminal). */
  cancelled?: () => boolean
  intervalMs?: number
  /** Hard ceiling on the whole watch. */
  maxMs?: number
  /** How long to wait for the agent to report `working` before an idle state counts as done. */
  graceMs?: number
}

export const SHOWN_LINES = 80

/** Lines after the last echo of the prompt (when found), trailing blanks dropped, newest SHOWN_LINES. */
export function replyLines(lines: readonly string[], prompt: string): string[] {
  const needle = prompt.trim().split('\n')[0].slice(0, 40)
  let start = 0
  if (needle) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].includes(needle)) {
        start = i
        break
      }
    }
  }
  const out = lines.slice(start)
  while (out.length && !out[out.length - 1].trim()) out.pop()
  return out.slice(-SHOWN_LINES)
}

export async function watchReply(deps: WatchDeps): Promise<WatchUpdate> {
  const interval = deps.intervalMs ?? 1500
  const maxMs = deps.maxMs ?? 10 * 60_000
  const graceMs = deps.graceMs ?? 8_000
  const started = deps.now()
  let sawWorking = false

  for (;;) {
    await deps.sleep(interval)
    if (deps.cancelled?.()) return { lines: [], state: null, phase: 'idle' }
    const state = await deps.readState()
    if (state === 'gone') {
      const update: WatchUpdate = { lines: [], state, phase: 'gone' }
      deps.report(update)
      return update
    }
    const lines = await deps.readLines()
    if (state === 'working') sawWorking = true
    const elapsed = deps.now() - started
    const settled = state !== 'working' && (sawWorking || elapsed >= graceMs)
    const phase: WatchUpdate['phase'] = settled ? 'idle' : elapsed >= maxMs ? 'timeout' : 'running'
    const update = { lines, state, phase }
    deps.report(update)
    if (phase !== 'running') return update
  }
}
