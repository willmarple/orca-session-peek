import type { AgentState } from './watch'

export type SendTarget = {
  /** What agents.list says runs in the terminal now, or null when the terminal runs no agent. */
  live: { sessionId: string | null; state: AgentState } | null
  sessionId: string
  workspaceId: string
}

export type Refusal = { code: 'conflict' | 'action_failed'; message: string }

/** States where typed text interrupts a turn or answers a prompt the agent is showing. */
export function needsForce(state: AgentState | null | undefined): boolean {
  return state === 'working' || state === 'blocked' || state === 'waiting'
}

/** Why a prompt must not be sent, or null when it may. */
export function sendRefusal(target: SendTarget, force: boolean): Refusal | null {
  if (!target.live) return { code: 'action_failed', message: 'That terminal no longer runs an agent. Not sent.' }
  if (target.live.sessionId !== target.sessionId) {
    return { code: 'action_failed', message: 'That terminal now runs a different session. Refresh. Not sent.' }
  }
  if (!force && needsForce(target.live.state)) {
    return {
      code: 'conflict',
      message:
        target.live.state === 'working'
          ? 'The agent is mid-turn. Tick "Send anyway" to interrupt it.'
          : 'The agent is waiting on a question or permission prompt; your text would answer it. Tick "Send anyway" to send.'
    }
  }
  return null
}
