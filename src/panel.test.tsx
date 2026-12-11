import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel'
import type { SessionRow } from './protocol'

const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 's', agent: 'claude', title: 't', workspaceId: 'w', workspaceName: 'web', branch: null,
  updatedAt: 1, tabName: null, workspaceKind: null, kind: null, terminalId: null, terminalWorkspaceId: null, state: null, ...over
})
const rows = [
  row({ sessionId: 'a', title: 'Fix login', kind: 'terminal', terminalId: 't1', terminalWorkspaceId: 'w2', state: 'done', updatedAt: 2 }),
  row({ sessionId: 'b', title: 'Docs pass', updatedAt: 1 }),
  row({ sessionId: 'c', title: 'My own', kind: 'terminal', terminalId: 't3', terminalWorkspaceId: 'w1', state: 'done' })
]

let view: TestPanel | undefined
afterEach(() => view?.unmount())

function host(requests: Record<string, (input: any) => unknown> = {}) {
  return mockHost({
    requests: {
      'sessions.list': () => ({ sessions: rows, truncated: false }),
      'peek.read': () => ({ lines: ['earlier output'], state: 'done' }),
      ...requests
    } as never
  })
}

test('filters as you type; a not-running session cannot be picked', async () => {
  view = await mount(panelModule, { host: host() })
  await view.type({ label: 'Search sessions' }, 'login')
  assert.equal(view.find({ testId: 'b' }), null)
  await view.type({ label: 'Search sessions' }, '', { replace: true })
  await view.press({ testId: 'b' }).catch(() => undefined)
  assert.equal(view.find({ label: 'Prompt' }), null)
  assert.deepEqual(view.errors, [])
})

test('pick a live session, send a prompt, show the reply as it streams', async () => {
  const sent: unknown[] = []
  view = await mount(panelModule, {
    host: host({
      'peek.send': (input: unknown) => {
        sent.push(input)
        return { sent: true }
      }
    })
  })
  await view.press({ testId: 'a' })
  assert.ok(view.find({ label: 'Newest output' }))
  await view.type({ label: 'Prompt' }, 'status?')
  await view.press({ role: 'button', text: 'Send' })
  assert.deepEqual(sent, [{ target: { kind: 'terminal', sessionId: 'a', terminalId: 't1', workspaceId: 'w2' }, prompt: 'status?', force: false }])
  await view.post('peek.output', { key: 'terminal:t1', lines: ['status?', 'all green'], state: 'done', phase: 'idle' })
  assert.match(String(view.find({ label: 'Newest output' })?.props?.code ?? JSON.stringify(view.tree())), /all green/)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('any live session can be prompted, in any workspace', async () => {
  view = await mount(panelModule, { host: host() })
  await view.press({ testId: 'c' })
  assert.ok(view.find({ label: 'Prompt' }))
})

test('a refused send shows the reason', async () => {
  view = await mount(panelModule, {
    host: host({
      'peek.send': () => {
        throw hostError('conflict', 'The agent is mid-turn.')
      }
    })
  })
  await view.press({ testId: 'a' })
  await view.type({ label: 'Prompt' }, 'go')
  await view.press({ role: 'button', text: 'Send' })
  assert.match(JSON.stringify(view.tree()), /mid-turn/)
})

test('a conflict from the worker reveals "Send anyway" even when the row looked idle', async () => {
  let calls = 0
  view = await mount(panelModule, {
    host: host({
      'peek.send': (input: { force: boolean }) => {
        calls++
        if (!input.force) throw hostError('conflict', 'The agent is mid-turn.')
        return { sent: true }
      }
    })
  })
  await view.press({ testId: 'a' })
  await view.type({ label: 'Prompt' }, 'go')
  await view.press({ role: 'button', text: 'Send' })
  assert.ok(view.find({ label: 'Send anyway' }))
  await view.toggle({ label: 'Send anyway' })
  await view.press({ role: 'button', text: 'Send' })
  assert.equal(calls, 2)
})

