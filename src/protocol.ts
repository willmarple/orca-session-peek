// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { AgentState, WatchUpdate } from './watch'

/** One agent session as the panel lists it. */
export type SessionRow = {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  /** Orca's display name for the workspace the terminal is in (else the session's own workspace). */
  workspaceName: string | null
  workspaceKind: 'worktree' | 'folder' | null
  /** The terminal's tab name as Will set it, cut at " - "; null when no terminal runs the session. */
  tabName: string | null
  branch: string | null
  updatedAt: number
  /** The live Orca terminal running this session, or null when none does (not promptable). */
  terminalId: string | null
  /** Workspace that terminal lives in. */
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
    /** The workspace focused now: sessions there are never prompted (it may be the caller's own). */
    'origin.read': { output: { workspaceId: string | null } }
    /**
     * Types `prompt` into the session's live terminal and presses Enter, then watches the reply
     * (posted as `peek.output`). Refused with `conflict` while the agent is working unless
     * `force`, and with `not_permitted` for a terminal in the origin workspace.
     */
    'peek.send': {
      input: {
        sessionId: string
        terminalId: string
        workspaceId: string
        prompt: string
        originWorkspaceId: string | null
        force?: boolean
      }
      output: { sent: boolean }
    }
    /** Reads the newest output of a live session once, without sending anything. */
    'peek.read': {
      input: { terminalId: string; workspaceId: string }
      output: { lines: string[]; state: AgentState | null }
    }
  }
  interface PluginPanelEvents {
    'peek.output': WatchUpdate & { terminalId: string }
  }
}
