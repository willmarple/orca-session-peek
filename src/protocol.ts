// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

/** One agent session as the panel lists it. */
export type SessionRow = {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  workspaceName: string | null
  branch: string | null
  updatedAt: number
  running: boolean
  /** Full-text matches only: the matching passage. */
  snippet?: string
}

/** A session this plugin brought up, listed in the panel until it is closed. */
export type Peek = {
  terminalId: string
  sessionId: string
  agent: string
  title: string
  /** Workspace the peek terminal lives in. */
  workspaceId: string
  /** True when this plugin started the terminal (agent.resume `started`); only those are closed. */
  owned: boolean
  /** Workspace that was focused when the peek opened, refocused on close. */
  returnWorkspaceId: string | null
  openedAt: number
}

declare module 'orca' {
  interface PluginRequests {
    /** Every session in Agent Session History, newest first. */
    'sessions.list': { output: { sessions: SessionRow[]; truncated: boolean } }
    /** Full-text search through `orca search`, best match first. */
    'sessions.fulltext': {
      input: { query: string }
      output: { ok: boolean; sessions: SessionRow[]; error?: string }
    }
    /** Resumes a session in the focused workspace (or focuses it if it already runs). */
    'peek.open': {
      input: { sessionId: string; agent: string; title: string }
      output: { peek: Peek; note: string }
    }
    /** Closes a peek this plugin opened (or forgets one it only focused) and refocuses. */
    'peek.close': { input: { terminalId: string }; output: { closed: boolean; note: string } }
    /** Open peeks, with ones whose terminal is gone dropped. */
    'peeks.list': { output: { peeks: Peek[] } }
  }
  interface PluginPanelEvents {
    'peeks.changed': { peeks: Peek[] }
  }
}
