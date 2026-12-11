// The plugin's worker: lists and searches sessions, resumes one in the focused workspace, and
// closes what it opened. Open peeks live in orca.storage because an idle worker is stopped.
import type { HostMethods } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import { fullTextSearch, showPanel } from './cli'
import type { Peek, SessionRow } from './protocol'

const PEEKS = 'peeks'

/** Agents `agent.resume` accepts (host API 1.10). */
export const RESUMABLE = new Set([
  'claude', 'codebuddy', 'codex', 'qoder', 'qoder-cn', 'qwen-code', 'gemini', 'antigravity',
  'opencode', 'opencode2', 'pi', 'mimo-code', 'droid', 'grok', 'devin', 'omp', 'prime-agent',
  'copilot', 'cursor', 'kimi', 'muse', 'zcode', 'dsh', 'jcode', 'kiro', 'hermes'
])
type ResumableAgent = HostMethods['agent.resume']['params']['agent']

function fail(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

export default function activate(orca: OrcaWorkerApi): void {
  const call = orca.host.call.bind(orca.host)

  async function readPeeks(): Promise<Peek[]> {
    const value = await orca.storage.get(PEEKS)
    return Array.isArray(value) ? (value as unknown as Peek[]) : []
  }

  async function writePeeks(peeks: Peek[]): Promise<Peek[]> {
    await orca.storage.set(PEEKS, peeks as unknown as Parameters<typeof orca.storage.set>[1])
    orca.panels.post('peeks.changed', { peeks })
    return peeks
  }

  async function workspaceNames(): Promise<Map<string, string>> {
    const names = new Map<string, string>()
    try {
      const { workspaces } = await call('workspace.list', {})
      for (const ws of workspaces) names.set(ws.id, ws.name)
    } catch (error) {
      orca.log(`workspace.list failed: ${String(error)}`)
    }
    return names
  }

  async function terminalExists(workspaceId: string, terminalId: string): Promise<boolean> {
    try {
      const { terminals } = await call('terminal.list', { workspaceId })
      return terminals.some((t) => t.id === terminalId)
    } catch {
      return false
    }
  }

  async function listSessions(): Promise<{ sessions: SessionRow[]; truncated: boolean }> {
    const [{ sessions, truncated }, names] = await Promise.all([
      call('agent.listSessions', {}),
      workspaceNames()
    ])
    return {
      truncated,
      sessions: sessions.map((s) => ({
        sessionId: s.sessionId,
        agent: s.agent,
        title: s.title,
        workspaceId: s.workspaceId,
        workspaceName: s.workspaceId ? (names.get(s.workspaceId) ?? null) : null,
        branch: s.branch,
        updatedAt: s.updatedAt,
        running: s.running
      }))
    }
  }

  orca.panels.handle('sessions.list', () => listSessions())

  orca.panels.handle('sessions.fulltext', async ({ query }) => {
    if (!query.trim()) return { ok: true, sessions: [] }
    let hits
    try {
      hits = await fullTextSearch(query.trim())
    } catch (error) {
      return { ok: false, sessions: [], error: error instanceof Error ? error.message : String(error) }
    }
    // Join with history so workspace and the running flag match the plain list.
    const known = new Map<string, SessionRow>()
    try {
      for (const row of (await listSessions()).sessions) known.set(row.sessionId, row)
    } catch (error) {
      orca.log(`agent.listSessions failed during full-text join: ${String(error)}`)
    }
    const seen = new Set<string>()
    const sessions: SessionRow[] = []
    for (const hit of hits) {
      if (seen.has(hit.sessionId)) continue
      seen.add(hit.sessionId)
      const base = known.get(hit.sessionId)
      sessions.push({
        sessionId: hit.sessionId,
        agent: base?.agent ?? hit.agent,
        title: base?.title ?? hit.title,
        workspaceId: base?.workspaceId ?? null,
        workspaceName: base?.workspaceName ?? (hit.cwd ? hit.cwd.split('/').pop() || null : null),
        branch: base?.branch ?? hit.branch ?? null,
        updatedAt: base?.updatedAt ?? (hit.updatedAt ? Date.parse(hit.updatedAt) : 0),
        running: base?.running ?? false,
        snippet: hit.evidence?.snippet
      })
    }
    return { ok: true, sessions }
  })

  orca.panels.handle('peek.open', async ({ sessionId, agent, title }) => {
    if (!RESUMABLE.has(agent)) throw fail('invalid_params', `Orca cannot resume ${agent} sessions by id.`)
    const context = await call('workspace.readContext', {})
    if (!context?.workspaceId) throw fail('action_failed', 'Focus a workspace first: the session opens there.')

    const { terminalId, started } = await call('agent.resume', {
      workspaceId: context.workspaceId,
      agent: agent as ResumableAgent,
      sessionId
    })
    const focus = await call('terminal.focus', { terminalId }).catch((error: unknown) => {
      orca.log(`terminal.focus failed: ${String(error)}`)
      return { focused: false }
    })

    const peeks = (await readPeeks()).filter((p) => p.terminalId !== terminalId)
    const peek: Peek = {
      terminalId,
      sessionId,
      agent,
      title,
      // A session already running may live in another workspace; the id is what we know.
      workspaceId: context.workspaceId,
      owned: started,
      returnWorkspaceId: context.workspaceId,
      openedAt: Date.now()
    }
    await writePeeks([...peeks, peek])
    const where = started ? 'Opened' : 'Already running: focused its terminal'
    return { peek, note: focus.focused ? where : `${where} (focus did not move)` }
  })

  orca.panels.handle('peek.close', async ({ terminalId }) => {
    const peeks = await readPeeks()
    const peek = peeks.find((p) => p.terminalId === terminalId)
    if (!peek) throw fail('invalid_params', 'That peek is no longer listed.')
    const rest = peeks.filter((p) => p.terminalId !== terminalId)

    let closed = false
    let note: string
    if (peek.owned) {
      // terminal.close accepts terminals of the focused workspace: make sure it is focused.
      const context = await call('workspace.readContext', {})
      if (context?.workspaceId !== peek.workspaceId) {
        await call('workspace.open', { workspaceId: peek.workspaceId })
      }
      try {
        await call('terminal.close', { terminalId })
        closed = true
        note = 'Closed'
      } catch (error) {
        if (codeOf(error) === 'action_failed' && !(await terminalExists(peek.workspaceId, terminalId))) {
          note = 'Already closed'
        } else {
          throw error
        }
      }
    } else {
      // Never close a session that was running before the peek: just stop tracking it.
      note = 'Left running (it was open before the peek)'
    }

    if (peek.returnWorkspaceId) {
      const context = await call('workspace.readContext', {})
      if (context?.workspaceId !== peek.returnWorkspaceId) {
        await call('workspace.open', { workspaceId: peek.returnWorkspaceId }).catch((error: unknown) =>
          orca.log(`workspace.open failed: ${String(error)}`)
        )
      }
    }
    await writePeeks(rest)
    return { closed, note }
  })

  orca.panels.handle('peeks.list', async () => {
    const peeks = await readPeeks()
    const live: Peek[] = []
    for (const peek of peeks) {
      if (await terminalExists(peek.workspaceId, peek.terminalId)) live.push(peek)
    }
    if (live.length !== peeks.length) await writePeeks(live)
    return { peeks: live }
  })

  orca.commands.register('session-peek.show', async () => {
    try {
      await showPanel()
      return 'Session Peek is open in the right sidebar.'
    } catch (error) {
      orca.log(`showPanel failed: ${String(error)}`)
      return 'Could not open the panel. Open "Session Peek" from the right sidebar.'
    }
  })
}
