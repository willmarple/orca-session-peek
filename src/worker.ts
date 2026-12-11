// The plugin's worker: lists and searches sessions, maps each to the live Orca terminal or chat
// running it, sends a prompt there and reports the reply until the agent stops working.
import type { OrcaWorkerApi } from 'orca/worker'
import { fullTextSearch, showPanel, tabTitles } from './cli'
import { cleanTabTitle } from './labels'
import { listChats, readChat, sendToChat, showChat, waitForTurn, waitState, type ListedAgent } from './chat'
import { targetKey, type PeekTarget, type SessionRow } from './protocol'
import { sendRefusal } from './rules'
import { replyLines, watchReply, type AgentState } from './watch'

export type LiveAgent = { terminalId: string; workspaceId: string; state: AgentState; paneTitle: string | null }

/** Timing knobs; tests shrink them. */
export const timing = {
  intervalMs: 1500,
  maxMs: 10 * 60_000,
  graceMs: 8_000,
  /** Seconds each `orca agent wait` blocks before the panel gets a fresh read of a chat. */
  chatWaitSeconds: 30,
  chatIntervalMs: 250,
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now()
}

/** Bumped on activate and deactivate so a stopping worker ends its watches. */
let generation = 0

export function deactivate(): void {
  generation++
}

/**
 * History rows plus open chats. A chat whose id is also a history session replaces that row, so
 * one session never lists twice.
 */
export function mergeChats(rows: readonly SessionRow[], chats: readonly SessionRow[]): SessionRow[] {
  const chatIds = new Set(chats.map((c) => c.sessionId))
  return [...rows.filter((r) => !chatIds.has(r.sessionId)), ...chats]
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

  function chatRow(chat: ListedAgent, byId: Map<string, Ws>): SessionRow {
    const ws = byId.get(chat.worktreeId)
    return {
      sessionId: chat.orcaSessionId,
      agent: chat.agent,
      title: chat.title ?? '',
      workspaceId: chat.worktreeId,
      workspaceName: ws?.name ?? chat.workspace,
      workspaceKind: ws?.kind ?? (chat.worktreeId.startsWith('folder:') ? 'folder' : 'worktree'),
      // A chat's title is its tab name.
      tabName: cleanTabTitle(chat.title),
      branch: null,
      updatedAt: chat.updatedAt,
      kind: 'chat',
      terminalId: null,
      terminalWorkspaceId: chat.worktreeId,
      state: chat.state
    }
  }

  async function listSessions(): Promise<{ sessions: SessionRow[]; truncated: boolean }> {
    const [{ sessions, truncated }, wsList, tabs, chats] = await Promise.all([
      call('agent.listSessions', {}),
      workspaces(),
      tabTitles().catch((error: unknown) => {
        orca.log(`tab titles unavailable, using pane titles: ${String(error)}`)
        return new Map<string, string>()
      }),
      listChats().catch((error: unknown) => {
        orca.log(`chat agents unavailable: ${String(error)}`)
        return [] as ListedAgent[]
      })
    ])
    const byId = new Map(wsList.map((ws) => [ws.id, ws]))
    const live = await liveAgents(wsList)
    const rows: SessionRow[] = sessions.map((s) => {
        const agent = live.get(s.sessionId)
        // A live session is labelled by where its terminal is, as shown in the sidebar.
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
          kind: agent ? ('terminal' as const) : null,
          terminalId: agent?.terminalId ?? null,
          terminalWorkspaceId: agent?.workspaceId ?? null,
          state: agent?.state ?? null
        }
      })
    return { truncated, sessions: mergeChats(rows, chats.map((c) => chatRow(c, byId))) }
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
        kind: base?.kind ?? null,
        terminalId: base?.terminalId ?? null,
        terminalWorkspaceId: base?.terminalWorkspaceId ?? null,
        state: base?.state ?? null,
        snippet: hit.evidence?.snippet
      })
    }
    return { ok: true, sessions }
  })

  /** What runs at the target now, for the send guards. */
  async function liveAt(target: PeekTarget) {
    if (target.kind === 'chat') {
      const place = await showChat(target.sessionId)
      return place ? { sessionId: place.orcaSessionId, state: place.state } : null
    }
    return stateOf(target.workspaceId, target.terminalId)
  }

  orca.panels.handle('peek.read', async ({ target }) => {
    // Only live agents: the panel is not a general terminal reader.
    const live = await liveAt(target)
    if (!live) throw fail('action_failed', 'That session is no longer open in Orca.')
    if (target.kind === 'chat') {
      const { lines } = await readChat(target.sessionId)
      return { lines, state: live.state }
    }
    return { lines: replyLines(await readTerminal(target.terminalId), ''), state: live.state }
  })

  orca.panels.handle('peek.send', async ({ target, prompt, force }) => {
    if (!prompt.trim()) throw fail('invalid_params', 'Type a prompt first.')
    // Re-check against Orca now, not what the panel last saw.
    const live = await liveAt(target)
    const workspaceId = target.kind === 'terminal' ? target.workspaceId : ''
    const refusal = sendRefusal({ live, sessionId: target.sessionId, workspaceId }, force === true)
    if (refusal) throw fail(refusal.code, refusal.message)

    const key = targetKey(target)
    let readState: () => Promise<AgentState | 'gone' | null>
    let readLines: () => Promise<string[]>
    let pace: { intervalMs: number; graceMs: number }
    if (target.kind === 'chat') {
      const requestId = await sendToChat(target.sessionId, prompt)
      // `orca agent wait` blocks until the turn ends (bounded), so no terminal-style polling.
      readState = async () => waitState(await waitForTurn(requestId, timing.chatWaitSeconds))
      readLines = async () => (await readChat(target.sessionId)).lines
      pace = { intervalMs: timing.chatIntervalMs, graceMs: 0 }
    } else {
      const { terminalId } = target
      const { accepted } = await call('terminal.sendText', { terminalId, text: prompt, enter: true })
      if (!accepted) throw fail('action_failed', 'Orca did not accept the text for that terminal.')
      readState = async () => (await stateOf(target.workspaceId, terminalId))?.state ?? 'gone'
      readLines = async () => replyLines(await readTerminal(terminalId), prompt)
      pace = { intervalMs: timing.intervalMs, graceMs: timing.graceMs }
    }

    const seq = ++watchSeq
    watches.set(key, seq)
    void watchReply({
      readState,
      readLines,
      report: (update) => orca.panels.post('peek.output', { ...update, key }),
      cancelled: () => generation !== myGeneration || watches.get(key) !== seq,
      sleep: timing.sleep,
      now: timing.now,
      maxMs: timing.maxMs,
      ...pace
    })
      .catch((error: unknown) => {
        orca.log(`watch ${key} failed: ${String(error)}`)
        orca.panels.post('peek.output', { key, lines: [], state: null, phase: 'error' })
      })
      .finally(() => {
        if (watches.get(key) === seq) watches.delete(key)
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
