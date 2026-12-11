import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { setCliRunner } from './cli'
import * as main from './worker'

const SESSIONS = {
  sessions: [
    { sessionId: 's1', agent: 'claude', title: 'Fix login', workspaceId: 'w1', hostId: 'local', branch: 'main', createdAt: 1, updatedAt: 10, messageCount: 4, totalTokens: 100, running: true },
    { sessionId: 's2', agent: 'codex', title: 'Docs pass', workspaceId: 'w2', hostId: 'local', branch: null, createdAt: 1, updatedAt: 20, messageCount: 2, totalTokens: 50, running: true },
    { sessionId: 's3', agent: 'claude', title: 'Old', workspaceId: 'w3', hostId: 'local', branch: null, createdAt: 1, updatedAt: 5, messageCount: 2, totalTokens: 50, running: false }
  ],
  truncated: false
}
const status = (terminalCount: number) => ({ state: 'active', unread: false, terminalCount, lastActivityAt: null })
const WORKSPACES = {
  workspaces: [
    { id: 'w1', kind: 'worktree', name: 'web', path: '/w1', branch: 'main', hostId: 'local', status: status(2) },
    { id: 'w2', kind: 'worktree', name: 'docs', path: '/w2', branch: 'main', hostId: 'local', status: status(1) },
    { id: 'w3', kind: 'worktree', name: 'idle', path: '/w3', branch: 'main', hostId: 'local', status: status(0) }
  ],
  truncated: false
}
const agent = (terminalId: string, sessionId: string, state: string) => ({
  terminalId, title: 't', agent: 'claude', state, stateStartedAt: 0, sessionId
})

type AgentsByWs = Record<string, ReturnType<typeof agent>[]>

function host(agents: AgentsByWs, extra: Record<string, unknown> = {}) {
  return mockHost({
    results: {
      'agent.listSessions': SESSIONS,
      'workspace.list': WORKSPACES,
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'web', terminals: [] },
      'agents.list': (params: { workspaceId?: string }) => ({ agents: agents[params.workspaceId ?? 'w1'] ?? [] }),
      'terminal.sendText': { accepted: true },
      'terminal.read': { lines: ['> hello', 'reply line'], truncated: false },
      ...extra
    }
  })
}

const LIVE: AgentsByWs = { w1: [agent('t1', 's1', 'done')], w2: [agent('t2', 's2', 'done')] }

// A fake clock: each poll's sleep advances time, so watches end quickly and deterministically.
let fakeNow = 0
Object.assign(main.timing, {
  intervalMs: 1000,
  maxMs: 10_000,
  graceMs: 2_000,
  now: () => fakeNow,
  sleep: async (ms: number) => {
    fakeNow += ms
    await new Promise((r) => setTimeout(r, 0))
  }
})
// Stands in for `orca terminal list --include-visual-layouts`: tab "API B" holds terminal t2.
const LAYOUTS = JSON.stringify({
  ok: true,
  result: {
    visualLayouts: [
      {
        worktreeId: 'w2',
        root: {
          type: 'group',
          tabs: [
            { tabId: 'tab2', title: 'API B - rate limits', panes: { type: 'split', children: [{ type: 'terminal', handle: 't2', tabId: 'tab2', title: 'pane title' }] } }
          ]
        }
      }
    ]
  }
})
const AGENT_LIST = JSON.stringify({
  ok: true,
  result: {
    agents: [
      { orcaSessionId: 'chat-1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'w2', workspace: 'docs', title: 'Release notes - draft', updatedAt: 30 },
      { orcaSessionId: 'orca-t2', kind: 'terminal', agent: 'claude', state: 'done', worktreeId: 'w2', workspace: 'docs', title: 'API B', updatedAt: 20 }
    ]
  }
})
const stubCli = async (args: readonly string[]) => {
  if (args[0] === 'terminal') return LAYOUTS
  if (args[0] === 'agent' && args[1] === 'list') return AGENT_LIST
  throw new Error(`unexpected CLI call ${args.join(' ')}`)
}
setCliRunner(stubCli)
afterEach(() => setCliRunner(stubCli))

test('maps each session to its live terminal across workspaces', async () => {
  const h = host(LIVE)
  const worker = await mountWorker(main, { host: h })
  const { sessions } = await worker.request('sessions.list')
  const byId = Object.fromEntries(sessions.map((s) => [s.sessionId, s]))
  assert.equal(byId.s1.terminalId, 't1')
  assert.equal(byId.s2.terminalId, 't2')
  assert.equal(byId.s2.terminalWorkspaceId, 'w2')
  assert.equal(byId.s2.workspaceName, 'docs')
  assert.equal(byId.s3.terminalId, null) // not running: not promptable
  // Tab name from the CLI layouts, cut at " - "; pane title when the CLI has no tab for it.
  assert.equal(byId.s2.tabName, 'API B')
  assert.equal(byId.s1.tabName, 't')
  assert.equal(byId.s3.tabName, null)
  assert.equal(byId.s2.workspaceKind, 'worktree')
  // Workspaces with no terminals are not asked.
  assert.deepEqual(h.callsOf('agents.list').map((p) => (p as { workspaceId: string }).workspaceId).sort(), ['w1', 'w2'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('falls back to pane titles when the CLI fails', async () => {
  setCliRunner(async () => {
    throw new Error('no cli')
  })
  const worker = await mountWorker(main, { host: host(LIVE) })
  const { sessions } = await worker.request('sessions.list')
  assert.equal(sessions.find((s) => s.sessionId === 's2')?.tabName, 't')
  await worker.deactivate()
})

test('one workspace failing agents.list does not hide the others', async () => {
  const h = host({}, {
    'agents.list': (params: { workspaceId?: string }) => {
      if (params.workspaceId === 'w1') throw new Error('boom')
      return { agents: [agent('t2', 's2', 'done')] }
    }
  })
  const worker = await mountWorker(main, { host: h })
  const { sessions } = await worker.request('sessions.list')
  assert.equal(sessions.find((s) => s.sessionId === 's2')?.terminalId, 't2')
  assert.equal(sessions.find((s) => s.sessionId === 's1')?.terminalId, null)
  await worker.deactivate()
})

const SEND = { target: { kind: 'terminal' as const, sessionId: 's2', terminalId: 't2', workspaceId: 'w2' }, prompt: 'hello' }

test('peek.send types the prompt with Enter, then reports the reply until idle', async () => {
  let reads = 0
  const h = host({}, {
    'agents.list': () => ({ agents: [agent('t2', 's2', reads++ < 2 ? (reads === 1 ? 'done' : 'working') : 'done')] })
  })
  const worker = await mountWorker(main, { host: h })
  assert.deepEqual(await worker.request('peek.send', SEND), { sent: true })
  assert.deepEqual(h.callsOf('terminal.sendText'), [{ terminalId: 't2', text: 'hello', enter: true }])
  // Let the background watch run to completion.
  for (let i = 0; i < 20 && !worker.posts.some((p) => (p.payload as { phase: string }).phase !== 'running'); i++) {
    await new Promise((r) => setTimeout(r, 0))
  }
  const phases = worker.posts.map((p) => (p.payload as { phase: string }).phase)
  assert.deepEqual(phases, ['running', 'idle'])
  assert.deepEqual((worker.posts.at(-1)?.payload as { lines: string[] }).lines, ['> hello', 'reply line'])
  assert.equal(h.callsOf('agent.resume').length, 0)
  await worker.deactivate()
})

test('peek.send refuses a working agent unless forced', async () => {
  const h = host({ w2: [agent('t2', 's2', 'working')] })
  const worker = await mountWorker(main, { host: h })
  await assert.rejects(worker.request('peek.send', SEND), (e: unknown) => (e as { code?: string }).code === 'conflict')
  assert.equal(h.callsOf('terminal.sendText').length, 0)
  assert.deepEqual(await worker.request('peek.send', { ...SEND, force: true }), { sent: true })
  assert.equal(h.callsOf('terminal.sendText').length, 1)
  await worker.deactivate()
})

test('peek.send refuses an agent showing a permission prompt unless forced', async () => {
  const h = host({ w2: [agent('t2', 's2', 'blocked')] })
  const worker = await mountWorker(main, { host: h })
  await assert.rejects(worker.request('peek.send', SEND), (e: unknown) => (e as { code?: string }).code === 'conflict')
  assert.equal(h.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('a watch survives one failed read and reports error after repeated failures', async () => {
  let reads = 0
  const h = host({}, {
    'agents.list': () => {
      reads++
      // Read 1 is the send-time check; then fail once, recover, then fail for good.
      if (reads === 2 || reads >= 4) throw new Error('host busy')
      return { agents: [agent('t2', 's2', 'working')] }
    }
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('peek.send', { ...SEND, force: true })
  for (let i = 0; i < 40 && !worker.posts.some((p) => (p.payload as { phase: string }).phase !== 'running'); i++) {
    await new Promise((r) => setTimeout(r, 0))
  }
  assert.deepEqual(worker.posts.map((p) => (p.payload as { phase: string }).phase), ['running', 'error'])
  await worker.deactivate()
})

test('deactivate stops a live watch without posting', async () => {
  const h = host({ w2: [agent('t2', 's2', 'working')] })
  const worker = await mountWorker(main, { host: h })
  await worker.request('peek.send', { ...SEND, force: true })
  await worker.deactivate()
  const before = worker.posts.length
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
  assert.equal(worker.posts.length, before)
  assert.ok(before <= 1)
})

test('peek.read refuses a terminal that runs no agent', async () => {
  const h = host(LIVE)
  const worker = await mountWorker(main, { host: h })
  await assert.rejects(worker.request('peek.read', { target: { kind: 'terminal', sessionId: 's2', terminalId: 'plain-shell', workspaceId: 'w2' } }))
  assert.equal(h.callsOf('terminal.read').length, 0)
  await worker.deactivate()
})

test('peek.send refuses a terminal that now runs another session', async () => {
  const h = host({ w2: [agent('t2', 'someone-else', 'done')] })
  const worker = await mountWorker(main, { host: h })
  await assert.rejects(worker.request('peek.send', SEND))
  assert.equal(h.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('peek.read returns the newest output without sending', async () => {
  const h = host(LIVE)
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('peek.read', { target: { kind: 'terminal', sessionId: 's2', terminalId: 't2', workspaceId: 'w2' } })
  assert.deepEqual(answer, { lines: ['> hello', 'reply line'], state: 'done' })
  assert.equal(h.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('sessions.fulltext maps orca search hits onto live rows', async () => {
  let args: readonly string[] = []
  setCliRunner(async (a) => {
    if (a[0] === 'terminal') return LAYOUTS
    if (a[0] === 'agent') return AGENT_LIST
    args = a
    return JSON.stringify({
      ok: true,
      result: {
        hits: [
          { sessionId: 's2', agent: 'codex', title: 'Docs pass', evidence: { snippet: 'the [[peek]]' } },
          { sessionId: 's2', agent: 'codex', title: 'Docs pass' },
          { sessionId: 'zz', agent: 'claude', title: 'Elsewhere', cwd: '/x/proj', updatedAt: '2026-01-01T00:00:00Z' }
        ]
      }
    })
  })
  const worker = await mountWorker(main, { host: host(LIVE) })
  const answer = await worker.request('sessions.fulltext', { query: 'peek' })
  assert.deepEqual(args.slice(0, 2), ['search', '--query=peek'])
  assert.deepEqual(answer.sessions.map((s) => s.sessionId), ['s2', 'zz'])
  assert.equal(answer.sessions[0].terminalId, 't2')
  assert.equal(answer.sessions[0].tabName, 'API B')
  assert.equal(answer.sessions[0].snippet, 'the [[peek]]')
  assert.equal(answer.sessions[1].terminalId, null)
  assert.equal(answer.sessions[1].workspaceName, 'proj')
  await worker.deactivate()
})

test('sessions.fulltext reports a failed search instead of throwing', async () => {
  setCliRunner(async (a) => {
    if (a[0] === 'terminal') return LAYOUTS
    throw new Error('orca not found')
  })
  const worker = await mountWorker(main, { host: host(LIVE) })
  assert.deepEqual(await worker.request('sessions.fulltext', { query: 'xyz' }), { ok: false, sessions: [], error: 'orca not found' })
  await worker.deactivate()
})

test('the show command opens the panel through the CLI', async () => {
  let args: readonly string[] = []
  setCliRunner(async (a) => {
    args = a
    return JSON.stringify({ ok: true })
  })
  const worker = await mountWorker(main, { host: host(LIVE) })
  assert.match(String(await worker.command('session-peek.show')), /open/)
  assert.deepEqual(args, ['plugin', 'open', 'local.session-peek', '--panel', 'peek', '--json'])
  await worker.deactivate()
})

test('open chats list as promptable rows next to terminals, terminal agents not duplicated', async () => {
  const worker = await mountWorker(main, { host: host(LIVE) })
  const { sessions } = await worker.request('sessions.list')
  const chat = sessions.find((r) => r.sessionId === 'chat-1')
  assert.equal(chat?.kind, 'chat')
  assert.equal(chat?.tabName, 'Release notes')
  assert.equal(chat?.workspaceName, 'docs')
  assert.equal(chat?.state, 'done')
  // The terminal agent from `agent list` is already a history row: it is not added again.
  assert.equal(sessions.filter((r) => r.sessionId === 'orca-t2').length, 0)
  assert.equal(sessions.find((r) => r.sessionId === 's2')?.kind, 'terminal')
  await worker.deactivate()
})

test('mergeChats lets a chat replace a history row with the same id', () => {
  const base = { agent: 'claude', title: 't', workspaceId: null, workspaceName: null, workspaceKind: null, tabName: null, branch: null, updatedAt: 1, terminalId: null, terminalWorkspaceId: null, state: null }
  const merged = main.mergeChats(
    [{ ...base, sessionId: 'x', kind: null }, { ...base, sessionId: 'y', kind: null }],
    [{ ...base, sessionId: 'x', kind: 'chat', state: 'done' }]
  )
  assert.deepEqual(merged.map((r) => `${r.sessionId}:${r.kind}`), ['y:null', 'x:chat'])
})

const CHAT = { target: { kind: 'chat' as const, sessionId: 'chat-1' }, prompt: '-v please' }

function chatCli(state: string, waits: object[], calls: string[][]) {
  return async (args: readonly string[]) => {
    calls.push([...args])
    if (args[0] === 'terminal') return LAYOUTS
    if (args[1] === 'list') return AGENT_LIST
    if (args[1] === 'show') return JSON.stringify({ ok: true, result: { places: [{ orcaSessionId: 'chat-1', kind: 'chat', state }] } })
    if (args[1] === 'send') return JSON.stringify({ ok: true, result: { status: 'accepted', receipt: { requestId: 'req-1', orcaSessionId: 'chat-1' } } })
    if (args[1] === 'wait') return JSON.stringify({ ok: true, result: waits.shift() ?? { status: 'done', outcome: 'success' } })
    if (args[1] === 'read') {
      return JSON.stringify({ ok: true, result: { state: 'done', entries: [
        { kind: 'message', role: 'user', text: '-v please' },
        { kind: 'tool', name: 'Bash', state: 'completed' },
        { kind: 'message', role: 'assistant', text: 'All green.\nTwo files changed.' }
      ] } })
    }
    throw new Error(`unexpected CLI call ${args.join(' ')}`)
  }
}

test('chat send goes through orca agent send as single --flag= argv elements, then waits and reads', async () => {
  const calls: string[][] = []
  setCliRunner(chatCli('done', [{ status: 'timed_out', stage: 'running' }, { status: 'done', outcome: 'success' }], calls))
  const h = host(LIVE)
  const worker = await mountWorker(main, { host: h })
  assert.deepEqual(await worker.request('peek.send', CHAT), { sent: true })
  const send = calls.find((c) => c[1] === 'send')
  // A prompt starting with "-" stays inside its --text= element.
  assert.deepEqual(send, ['agent', 'send', '--id=orca_session_id:chat-1', '--text=-v please', '--json'])
  assert.equal(h.callsOf('terminal.sendText').length, 0)
  for (let i = 0; i < 40 && !worker.posts.some((p) => (p.payload as { phase: string }).phase !== 'running'); i++) {
    await new Promise((r) => setTimeout(r, 0))
  }
  const posts = worker.posts.map((p) => p.payload as { phase: string; key: string; lines: string[] })
  assert.deepEqual(posts.map((p) => p.phase), ['running', 'idle'])
  assert.equal(posts[1].key, 'chat:chat-1')
  assert.deepEqual(posts[1].lines, ['› -v please', '', '  ↳ Bash (completed)', '• All green.', '  Two files changed.'])
  assert.ok(calls.filter((c) => c[1] === 'wait').every((c) => c.includes('--request-id=req-1')))
  await worker.deactivate()
})

test('chat send refuses a busy or questioning chat unless forced, re-checked with agent show', async () => {
  for (const state of ['working', 'blocked', 'waiting']) {
    const calls: string[][] = []
    setCliRunner(chatCli(state, [], calls))
    const worker = await mountWorker(main, { host: host(LIVE) })
    await assert.rejects(worker.request('peek.send', CHAT), (e: unknown) => (e as { code?: string }).code === 'conflict')
    assert.equal(calls.filter((c) => c[1] === 'send').length, 0)
    assert.deepEqual(await worker.request('peek.send', { ...CHAT, force: true }), { sent: true })
    await worker.deactivate()
  }
})

test('chat send refuses a chat Orca no longer has open', async () => {
  const calls: string[][] = []
  setCliRunner(async (args) => {
    calls.push([...args])
    if (args[1] === 'show') return JSON.stringify({ ok: true, result: { places: [] } })
    return LAYOUTS
  })
  const worker = await mountWorker(main, { host: host(LIVE) })
  await assert.rejects(worker.request('peek.send', CHAT))
  assert.equal(calls.filter((c) => c[1] === 'send').length, 0)
  await worker.deactivate()
})

test('a chat waiting on a person ends the watch as idle', async () => {
  const calls: string[][] = []
  setCliRunner(chatCli('done', [{ status: 'timed_out', stage: 'running', blockedOn: 'permission' }], calls))
  const worker = await mountWorker(main, { host: host(LIVE) })
  await worker.request('peek.send', CHAT)
  for (let i = 0; i < 40 && !worker.posts.some((p) => (p.payload as { phase: string }).phase !== 'running'); i++) {
    await new Promise((r) => setTimeout(r, 0))
  }
  const last = worker.posts.at(-1)?.payload as { phase: string; state: string }
  assert.equal(last.phase, 'idle')
  assert.equal(last.state, 'blocked')
  await worker.deactivate()
})

test('peek.read of a chat returns its conversation', async () => {
  setCliRunner(chatCli('done', [], []))
  const worker = await mountWorker(main, { host: host(LIVE) })
  const answer = await worker.request('peek.read', { target: { kind: 'chat', sessionId: 'chat-1' } })
  assert.equal(answer.state, 'done')
  assert.equal(answer.lines.at(-1), '  Two files changed.')
  await worker.deactivate()
})
