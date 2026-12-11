// The plugin's worker: lists and searches sessions, maps each to the live Orca terminal running
// it, sends a prompt into that terminal and reports the reply until the agent stops working.
import type { OrcaWorkerApi } from 'orca/worker'
import { fullTextSearch, showPanel, tabTitles } from './cli'
import { cleanTabTitle } from './labels'
import type { SessionRow } from './protocol'
import { sendRefusal } from './rules'
import { replyLines, watchReply, type AgentState } from './watch'

export type LiveAgent = { terminalId: string; workspaceId: string; state: AgentState; paneTitle: string | null }

/** Timing knobs; tests shrink them. */
export const timing = {
  intervalMs: 1500,
  maxMs: 10 * 60_000,
  graceMs: 8_000,
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now()
}

/** Bumped on activate and deactivate so a stopping worker ends its watches. */
let generation = 0

export function deactivate(): void {
  generation++
}

function fail(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

export default function activate(orca: OrcaWorkerApi): void {
  const call = orca.host.call.bind(orca.host)
  const myGeneration = ++generation
  /** Newest watch per terminal; an older one stops when a new prompt goes to the same terminal. */
  const watches = new Map<string, number>()
  let watchSeq = 0

  type Ws = { id: string; name: string; kind: 'worktree' | 'folder'; busy: boolean }

  async function workspaces(): Promise<Ws[]> {
    try {
      const { workspaces } = await call('workspace.list', { includeStatus: true })
      return workspaces.map((ws) => ({
        id: ws.id,
        name: ws.name,
        kind: ws.kind,
        busy: ws.status ? ws.status.terminalCount > 0 : true
      }))
    } catch (error) {
      orca.log(`workspace.list failed: ${String(error)}`)
      return []
    }
  }

  /** agents.list takes a workspaceId from host API 1.10; before that only the focused one answers. */
  const perWorkspace = orca.api.major > 1 || orca.api.minor >= 10

  async function agentsIn(workspaceId: string) {
    return (await call('agents.list', perWorkspace ? { workspaceId } : {})).agents
  }

  /** sessionId -> the live terminal running it, across every workspace with terminals. */
  async function liveAgents(list: { id: string; busy: boolean }[]): Promise<Map<string, LiveAgent>> {
    const live = new Map<string, LiveAgent>()
    const targets = perWorkspace ? list.filter((ws) => ws.busy).map((ws) => ws.id) : [null]
    await Promise.all(
      targets.map(async (workspaceId) => {
        try {
          const agents = workspaceId ? await agentsIn(workspaceId) : (await call('agents.list', {})).agents
          const wsId = workspaceId ?? (await call('workspace.readContext', {}))?.workspaceId ?? ''
          for (const agent of agents) {
            if (agent.sessionId && agent.terminalId) {
              live.set(agent.sessionId, {
                terminalId: agent.terminalId,
                workspaceId: wsId,
                state: agent.state,
                paneTitle: agent.title
              })
            }
          }
        } catch (error) {
          orca.log(`agents.list(${workspaceId ?? 'focused'}) failed: ${String(error)}`)
        }
      })
    )
    return live
  }

  async function listSessions(): Promise<{ sessions: SessionRow[]; truncated: boolean }> {
    const [{ sessions, truncated }, wsList, tabs] = await Promise.all([
      call('agent.listSessions', {}),
      workspaces(),
      tabTitles().catch((error: unknown) => {
        orca.log(`tab titles unavailable, using pane titles: ${String(error)}`)
        return new Map<string, string>()
      })
    ])
    const byId = new Map(wsList.map((ws) => [ws.id, ws]))
    const live = await liveAgents(wsList)
    return {
      truncated,
      sessions: sessions.map((s) => {
        const agent = live.get(s.sessionId)
        // A live session is labelled by where its terminal is, which Will sees in the sidebar.
        const ws = byId.get(agent?.workspaceId ?? '') ?? byId.get(s.workspaceId ?? '')
        return {
          sessionId: s.sessionId,
          agent: s.agent,
          title: s.title,
          workspaceId: s.workspaceId,
          workspaceName: ws?.name ?? null,
          workspaceKind: ws?.kind ?? null,
          tabName: agent ? cleanTabTitle(tabs.get(agent.terminalId) ?? agent.paneTitle) : null,
          branch: s.branch,
          updatedAt: s.updatedAt,
          terminalId: agent?.terminalId ?? null,
          terminalWorkspaceId: agent?.workspaceId ?? null,
          state: agent?.state ?? null
        }
      })
    }
  }

  async function stateOf(workspaceId: string, terminalId: string) {
    const agent = (await agentsIn(workspaceId)).find((a) => a.terminalId === terminalId)
    return agent ? { sessionId: agent.sessionId ?? null, state: agent.state } : null
  }

  async function readTerminal(terminalId: string): Promise<string[]> {
    return (await call('terminal.read', { terminalId, maxLines: 400 })).lines
  }

  orca.panels.handle('sessions.list', () => listSessions())

  orca.panels.handle('sessions.fulltext', async ({ query }) => {
    if (!query.trim()) return { ok: true, sessions: [] }
    let hits
    try {
      hits = await fullTextSearch(query.trim())
    } catch (error) {
      orca.log(`orca search failed: ${String(error)}`)
      return { ok: false, sessions: [], error: error instanceof Error ? error.message : String(error) }
    }
    // Join with history so workspace and the live terminal match the plain list.
    const known = new Map<string, SessionRow>()
    try {
      for (const row of (await listSessions()).sessions) known.set(row.sessionId, row)
    } catch (error) {
      orca.log(`session list failed during full-text join: ${String(error)}`)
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
        workspaceKind: base?.workspaceKind ?? null,
        tabName: base?.tabName ?? null,
        branch: base?.branch ?? hit.branch ?? null,
        updatedAt: base?.updatedAt ?? (Date.parse(hit.updatedAt ?? '') || 0),
        terminalId: base?.terminalId ?? null,
        terminalWorkspaceId: base?.terminalWorkspaceId ?? null,
        state: base?.state ?? null,
        snippet: hit.evidence?.snippet
      })
    }
    return { ok: true, sessions }
  })

  orca.panels.handle('peek.read', async ({ terminalId, workspaceId }) => {
    // Only agent terminals: the panel is not a general terminal reader.
    const live = await stateOf(workspaceId, terminalId)
    if (!live) throw fail('action_failed', 'That terminal no longer runs an agent.')
    return { lines: replyLines(await readTerminal(terminalId), ''), state: live.state }
  })

  orca.panels.handle('peek.send', async (input) => {
    const { sessionId, terminalId, workspaceId, prompt } = input
    if (!prompt.trim()) throw fail('invalid_params', 'Type a prompt first.')
    // Re-check against Orca now, not what the panel last saw.
    const live = await stateOf(workspaceId, terminalId)
    const refusal = sendRefusal({ live, sessionId, workspaceId }, input.force === true)
    if (refusal) throw fail(refusal.code, refusal.message)

    const { accepted } = await call('terminal.sendText', { terminalId, text: prompt, enter: true })
    if (!accepted) throw fail('action_failed', 'Orca did not accept the text for that terminal.')

    const seq = ++watchSeq
    watches.set(terminalId, seq)
    void watchReply({
      readState: async () => (await stateOf(workspaceId, terminalId))?.state ?? 'gone',
      readLines: async () => replyLines(await readTerminal(terminalId), prompt),
      report: (update) => orca.panels.post('peek.output', { ...update, terminalId }),
      cancelled: () => generation !== myGeneration || watches.get(terminalId) !== seq,
      sleep: timing.sleep,
      now: timing.now,
      intervalMs: timing.intervalMs,
      maxMs: timing.maxMs,
      graceMs: timing.graceMs
    })
      .catch((error: unknown) => {
        orca.log(`watch ${terminalId} failed: ${String(error)}`)
        orca.panels.post('peek.output', { terminalId, lines: [], state: null, phase: 'error' })
      })
      .finally(() => {
        if (watches.get(terminalId) === seq) watches.delete(terminalId)
      })
    return { sent: true }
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
