import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel'
import type { SessionRow } from './protocol'

const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 's', agent: 'claude', title: 't', workspaceId: 'w', workspaceName: 'web', branch: null,
  updatedAt: 1, terminalId: null, terminalWorkspaceId: null, state: null, ...over
})
const rows = [
  row({ sessionId: 'a', title: 'Fix login', terminalId: 't1', terminalWorkspaceId: 'w2', state: 'done', updatedAt: 2 }),
  row({ sessionId: 'b', title: 'Docs pass', updatedAt: 1 }),
  row({ sessionId: 'c', title: 'My own', terminalId: 't3', terminalWorkspaceId: 'w1', state: 'done' })
]

let view: TestPanel | undefined
afterEach(() => view?.unmount())

function host(requests: Record<string, (input: any) => unknown> = {}) {
  return mockHost({
    requests: {
      'sessions.list': () => ({ sessions: rows, truncated: false }),
      'origin.read': () => ({ workspaceId: 'w1' }),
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
  assert.deepEqual(sent, [{ sessionId: 'a', terminalId: 't1', workspaceId: 'w2', prompt: 'status?', originWorkspaceId: 'w1', force: false }])
  await view.post('peek.output', { terminalId: 't1', lines: ['status?', 'all green'], state: 'done', phase: 'idle' })
  assert.match(String(view.find({ label: 'Newest output' })?.props?.code ?? JSON.stringify(view.tree())), /all green/)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('a session in the origin workspace shows no prompt box', async () => {
  view = await mount(panelModule, { host: host() })
  await view.press({ testId: 'c' })
  assert.equal(view.find({ label: 'Prompt' }), null)
  assert.ok(view.find({ text: 'Not promptable from here' }) || /Not promptable/.test(JSON.stringify(view.tree())))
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
