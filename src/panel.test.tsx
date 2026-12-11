import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel'
import type { SessionRow } from './protocol'

const rows: SessionRow[] = [
  { sessionId: 'a', agent: 'claude', title: 'Fix login', workspaceId: 'w1', workspaceName: 'web', branch: 'main', updatedAt: 1, running: false },
  { sessionId: 'b', agent: 'codex', title: 'Docs pass', workspaceId: 'w2', workspaceName: 'docs', branch: null, updatedAt: 2, running: true }
]

let view: TestPanel | undefined
afterEach(() => view?.unmount())

test('filters the list as you type and opens a pick', async () => {
  const opened: unknown[] = []
  const host = mockHost({
    requests: {
      'sessions.list': () => ({ sessions: rows, truncated: false }),
      'peeks.list': () => ({ peeks: [] }),
      'peek.open': (input) => {
        opened.push(input)
        return {
          peek: { terminalId: 't', sessionId: input.sessionId, agent: input.agent, title: input.title, workspaceId: 'w1', owned: true, returnWorkspaceId: 'w1', openedAt: 0 },
          note: 'Opened'
        }
      }
    }
  })
  view = await mount(panelModule, { host })
  assert.ok(view.find({ testId: 'b' }))
  await view.type({ label: 'Search sessions' }, 'login')
  assert.equal(view.find({ testId: 'b' }), null)
  await view.press({ testId: 'a' })
  assert.deepEqual(opened, [{ sessionId: 'a', agent: 'claude', title: 'Fix login' }])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('lists open peeks with a Close button that asks the worker', async () => {
  const closed: string[] = []
  const peek = { terminalId: 't1', sessionId: 'a', agent: 'claude', title: 'Fix login', workspaceId: 'w1', owned: true, returnWorkspaceId: 'w1', openedAt: 0 }
  const host = mockHost({
    requests: {
      'sessions.list': () => ({ sessions: rows, truncated: false }),
      'peeks.list': () => ({ peeks: [peek] }),
      'peek.close': ({ terminalId }) => {
        closed.push(terminalId)
        return { closed: true, note: 'Closed' }
      }
    }
  })
  view = await mount(panelModule, { host })
  await view.press({ role: 'button', text: 'Close' })
  assert.deepEqual(closed, ['t1'])
  await view.post('peeks.changed', { peeks: [] })
  assert.equal(view.find({ role: 'button', text: 'Close' }), null)
  assert.deepEqual(view.errors, [])
})
