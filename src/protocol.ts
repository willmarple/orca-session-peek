// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { AgentState, WatchUpdate } from './watch'

/** Where a prompt goes: a terminal (typed with Enter) or a chat (`orca agent send`). */
export type PeekTarget =
  | { kind: 'terminal'; sessionId: string; terminalId: string; workspaceId: string }
  | { kind: 'chat'; sessionId: string }

/** One key per target, for matching `peek.output` to the open conversation. */
export function targetKey(target: PeekTarget): string {
  return target.kind === 'chat' ? `chat:${target.sessionId}` : `terminal:${target.terminalId}`
}

/** The target a row can be prompted at, or null when it is not running. */
export function rowTarget(row: SessionRow): PeekTarget | null {
  if (row.kind === 'chat') return { kind: 'chat', sessionId: row.sessionId }
  if (row.kind === 'terminal' && row.terminalId && row.terminalWorkspaceId) {
    return { kind: 'terminal', sessionId: row.sessionId, terminalId: row.terminalId, workspaceId: row.terminalWorkspaceId }
  }
  return null
}

/** One agent session as the panel lists it. For a chat, `sessionId` is its Orca session id. */
export type SessionRow = {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  /** Orca's display name for the workspace the terminal is in (else the session's own workspace). */
  workspaceName: string | null
  workspaceKind: 'worktree' | 'folder' | null
  /** The terminal's tab name as the person set it, cut at " - "; null when no terminal runs the session. */
  tabName: string | null
  branch: string | null
  updatedAt: number
  /** How the session can be prompted: a live Orca terminal, an Orca chat tab, or null (not running). */
  kind: 'terminal' | 'chat' | null
  /** The live Orca terminal running this session (kind terminal). */
  terminalId: string | null
  /** Workspace the terminal or chat lives in. */
  terminalWorkspaceId: string | null
  state: AgentState | null
  /** Full-text matches only: the matching passage. */
  snippet?: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Every session in Agent Session History, newest first, with its live terminal if any. */
    'sessions.list': { output: { sessions: SessionRow[]; truncated: boolean } }
    /** Full-text search through `orca search`, best match first. */
    'sessions.fulltext': {
      input: { query: string }
      output: { ok: boolean; sessions: SessionRow[]; error?: string }
    }
    /**
     * Sends `prompt` to a live session, then watches the reply (posted as `peek.output`). A terminal
     * gets the text typed with Enter; a chat gets it through `orca agent send`. Refused with
     * `conflict` while the agent is working or waiting on a prompt unless `force`, and with
     * `action_failed` if the target no longer runs that session.
     */
    'peek.send': {
      input: { target: PeekTarget; prompt: string; force?: boolean }
      output: { sent: boolean }
    }
    /** Reads a live session's newest output (terminal text, or a chat's conversation) once. */
    'peek.read': {
      input: { target: PeekTarget }
      output: { lines: string[]; state: AgentState | null }
    }
  }
  interface PluginPanelEvents {
    'peek.output': WatchUpdate & { key: string }
  }
}
