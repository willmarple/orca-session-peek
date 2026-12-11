import type { AgentState } from './watch'

export type SendTarget = {
  /** What agents.list says runs in the terminal now, or null when the terminal runs no agent. */
  live: { sessionId: string | null; state: AgentState } | null
  sessionId: string
  workspaceId: string
}

export type Refusal = { code: 'not_permitted' | 'conflict' | 'action_failed'; message: string }

/** Why a prompt must not be sent, or null when it may. */
export function sendRefusal(
  target: SendTarget,
  originWorkspaceId: string | null,
  force: boolean
): Refusal | null {
  if (originWorkspaceId && target.workspaceId === originWorkspaceId) {
    return {
      code: 'not_permitted',
      message: 'This session is in the workspace you opened the panel from, so it may be your own. Not sent.'
    }
  }
  if (!target.live) return { code: 'action_failed', message: 'That terminal no longer runs an agent. Not sent.' }
  if (target.live.sessionId && target.live.sessionId !== target.sessionId) {
    return { code: 'action_failed', message: 'That terminal now runs a different session. Refresh. Not sent.' }
  }
  if (target.live.state === 'working' && !force) {
    return { code: 'conflict', message: 'The agent is mid-turn. Confirm "Send anyway" to interrupt it.' }
  }
  return null
}
