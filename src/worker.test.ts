import { afterEach, assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { setCliRunner } from './cli'
import * as main from './worker'

const SESSIONS = {
  sessions: [
    {
      sessionId: 's1', agent: 'claude', title: 'Fix login', workspaceId: 'w1', hostId: 'local',
      branch: 'main', createdAt: 1, updatedAt: 10, messageCount: 4, totalTokens: 100, running: false
    },
    {
      sessionId: 's2', agent: 'codex', title: 'Docs pass', workspaceId: 'w2', hostId: 'local',
      branch: null, createdAt: 1, updatedAt: 20, messageCount: 2, totalTokens: 50, running: true
    }
  ],
  truncated: false
}
const WORKSPACES = {
  workspaces: [
    { id: 'w1', kind: 'worktree', name: 'web', path: '/w1', branch: 'main', hostId: 'local' },
    { id: 'w2', kind: 'worktree', name: 'docs', path: '/w2', branch: 'main', hostId: 'local' }
  ],
  truncated: false
}
const CONTEXT = { workspaceId: 'w1', branch: 'main', displayName: 'web', terminals: [{ id: 't-home' }] }

function host(results: Record<string, unknown> = {}, storage: Record<string, unknown> = {}) {
  return mockHost({
    results: {
      'agent.listSessions': SESSIONS,
      'workspace.list': WORKSPACES,
      'workspace.readContext': CONTEXT,
      'terminal.focus': { focused: true },
      'terminal.close': { closed: true },
      'workspace.open': { opened: true },
      'terminal.list': { terminals: [{ id: 't-new' }], truncated: false },
      ...results
    },
    storage: storage as never
  })
}

afterEach(() => setCliRunner())

test('sessions.list joins workspace names', async () => {
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('sessions.list')
  assert.equal(answer.sessions.length, 2)
  assert.equal(answer.sessions[0].workspaceName, 'web')
  assert.equal(answer.sessions[1].running, true)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('peek.open resumes in the focused workspace, focuses it and records an owned peek', async () => {
  const h = host({ 'agent.resume': { terminalId: 't-new', started: true } })
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('peek.open', { sessionId: 's1', agent: 'claude', title: 'Fix login' })
  assert.deepEqual(h.callsOf('agent.resume'), [
    { workspaceId: 'w1', agent: 'claude', sessionId: 's1' }
  ])
  assert.deepEqual(h.callsOf('terminal.focus'), [{ terminalId: 't-new' }])
  assert.equal(answer.peek.owned, true)
  assert.equal(answer.note, 'Opened')
  assert.equal(worker.posts.at(-1)?.event, 'peeks.changed')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('peek.open with started=false focuses the existing terminal and never opens another', async () => {
  const h = host({ 'agent.resume': { terminalId: 't-existing', started: false } })
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('peek.open', { sessionId: 's2', agent: 'codex', title: 'Docs pass' })
  assert.equal(h.callsOf('agent.resume').length, 1)
  assert.equal(h.callsOf('terminal.create').length, 0)
  assert.deepEqual(h.callsOf('terminal.focus'), [{ terminalId: 't-existing' }])
  assert.equal(answer.peek.owned, false)
  assert.match(answer.note, /Already running/)
  await worker.deactivate()
})

test('peek.open refuses an agent Orca cannot resume', async () => {
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await assert.rejects(worker.request('peek.open', { sessionId: 'x', agent: 'mystery', title: '' }))
  assert.equal(h.callsOf('agent.resume').length, 0)
  await worker.deactivate()
})

test('peek.open needs a focused workspace', async () => {
  const h = host({ 'workspace.readContext': null })
  const worker = await mountWorker(main, { host: h })
  await assert.rejects(worker.request('peek.open', { sessionId: 's1', agent: 'claude', title: '' }), /Focus a workspace/)
  await worker.deactivate()
})

const OWNED = {
  terminalId: 't-new', sessionId: 's1', agent: 'claude', title: 'Fix login', workspaceId: 'w1',
  owned: true, returnWorkspaceId: 'w1', openedAt: 1
}

test('peek.close closes an owned peek and drops it', async () => {
  const h = host({}, { peeks: [OWNED] })
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('peek.close', { terminalId: 't-new' })
  assert.deepEqual(answer, { closed: true, note: 'Closed' })
  assert.deepEqual(h.callsOf('terminal.close'), [{ terminalId: 't-new' }])
  assert.equal(h.callsOf('workspace.open').length, 0) // already in w1
  assert.deepEqual(h.data().storage.peeks, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('peek.close refocuses the peek workspace first, then returns to the original one', async () => {
  const peek = { ...OWNED, workspaceId: 'w2', returnWorkspaceId: 'w1' }
  const h = host({ 'workspace.readContext': { ...CONTEXT, workspaceId: 'w1' } }, { peeks: [peek] })
  const worker = await mountWorker(main, { host: h })
  await worker.request('peek.close', { terminalId: 't-new' })
  // Opens w2 so terminal.close is allowed; the mock still reports w1 afterwards, so no second open.
  assert.deepEqual(h.callsOf('workspace.open'), [{ workspaceId: 'w2' }])
  assert.equal(h.callsOf('terminal.close').length, 1)
  await worker.deactivate()
})

test('peek.close never closes a session that was already running', async () => {
  const peek = { ...OWNED, owned: false, workspaceId: 'w2', returnWorkspaceId: 'w2' }
  const h = host({ 'workspace.readContext': { ...CONTEXT, workspaceId: 'w2' } }, { peeks: [peek] })
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('peek.close', { terminalId: 't-new' })
  assert.equal(answer.closed, false)
  assert.equal(h.callsOf('terminal.close').length, 0)
  assert.deepEqual(h.data().storage.peeks, [])
  await worker.deactivate()
})

test('peek.close treats a terminal the user already closed as closed', async () => {
  const h = host(
    {
      'terminal.close': () => {
        throw hostError('action_failed', 'no such terminal')
      },
      'terminal.list': { terminals: [], truncated: false }
    },
    { peeks: [OWNED] }
  )
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('peek.close', { terminalId: 't-new' })
  assert.deepEqual(answer, { closed: false, note: 'Already closed' })
  assert.deepEqual(h.data().storage.peeks, [])
  await worker.deactivate()
})

test('peeks.list drops peeks whose terminal is gone', async () => {
  const gone = { ...OWNED, terminalId: 't-gone' }
  const h = host({}, { peeks: [OWNED, gone] })
  const worker = await mountWorker(main, { host: h })
  const answer = await worker.request('peeks.list')
  assert.deepEqual(answer.peeks.map((p) => p.terminalId), ['t-new'])
  await worker.deactivate()
})

test('sessions.fulltext maps orca search hits onto history rows', async () => {
  let args: readonly string[] = []
  setCliRunner(async (a) => {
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
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('sessions.fulltext', { query: 'peek' })
  assert.deepEqual(args.slice(0, 3), ['search', '--query', 'peek'])
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.sessions.map((s) => s.sessionId), ['s2', 'zz'])
  assert.equal(answer.sessions[0].workspaceName, 'docs')
  assert.equal(answer.sessions[0].running, true)
  assert.equal(answer.sessions[0].snippet, 'the [[peek]]')
  assert.equal(answer.sessions[1].workspaceName, 'proj')
  await worker.deactivate()
})

test('sessions.fulltext reports a failed search instead of throwing', async () => {
  setCliRunner(async () => {
    throw new Error('orca not found')
  })
  const worker = await mountWorker(main, { host: host() })
  const answer = await worker.request('sessions.fulltext', { query: 'x' })
  assert.deepEqual(answer, { ok: false, sessions: [], error: 'orca not found' })
  await worker.deactivate()
})

test('the show command opens the panel through the CLI', async () => {
  let args: readonly string[] = []
  setCliRunner(async (a) => {
    args = a
    return JSON.stringify({ ok: true })
  })
  const worker = await mountWorker(main, { host: host() })
  assert.match(String(await worker.command('session-peek.show')), /open/)
  assert.deepEqual(args, ['plugin', 'open', 'local.session-peek', '--panel', 'peek', '--json'])
  await worker.deactivate()
})
