// Reads a terminal after a prompt until its agent stops working, reporting each read.
// Pure apart from what it is given, so tests drive it with a fake clock.

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

export type WatchUpdate = {
  lines: string[]
  state: AgentState | 'gone' | null
  /**
   * running: still reading; idle: the agent finished or needs a person; timeout: hit the ceiling;
   * gone: the terminal no longer runs the agent; error: reads kept failing; cancelled: superseded.
   */
  phase: 'running' | 'idle' | 'timeout' | 'gone' | 'error' | 'cancelled'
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
  /** Consecutive failed reads tolerated before giving up with `error`. */
  maxErrors?: number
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
  const maxErrors = deps.maxErrors ?? 3
  const started = deps.now()
  const cancelled: WatchUpdate = { lines: [], state: null, phase: 'cancelled' }
  let sawWorking = false
  let errors = 0

  for (;;) {
    await deps.sleep(interval)
    if (deps.cancelled?.()) return cancelled
    let state: AgentState | 'gone' | null
    let lines: string[] = []
    try {
      state = await deps.readState()
      if (state !== 'gone') lines = await deps.readLines()
      errors = 0
    } catch {
      // A transient host failure is not a finished reply: retry a few times first.
      if (++errors < maxErrors) continue
      if (deps.cancelled?.()) return cancelled
      const update: WatchUpdate = { lines: [], state: null, phase: 'error' }
      deps.report(update)
      return update
    }
    // A newer prompt may have taken over while this read was in flight.
    if (deps.cancelled?.()) return cancelled
    if (state === 'gone') {
      const update: WatchUpdate = { lines: [], state, phase: 'gone' }
      deps.report(update)
      return update
    }
    if (state === 'working') sawWorking = true
    const elapsed = deps.now() - started
    const settled = state !== 'working' && (sawWorking || elapsed >= graceMs)
    const phase: WatchUpdate['phase'] = settled ? 'idle' : elapsed >= maxMs ? 'timeout' : 'running'
    const update = { lines, state, phase }
    deps.report(update)
    if (phase !== 'running') return update
  }
}
