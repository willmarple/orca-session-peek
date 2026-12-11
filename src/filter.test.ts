import { assert, test } from 'orca/testing'
import { filterSessions } from './filter'
import type { SessionRow } from './protocol'

const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 's',
  agent: 'claude',
  title: '',
  workspaceId: null,
  workspaceName: null,
  branch: null,
  updatedAt: 0,
  terminalId: null,
  terminalWorkspaceId: null,
  state: null,
  ...over
})

const rows = [
  row({ sessionId: 'a', title: 'Fix login bug', workspaceName: 'web', branch: 'main', updatedAt: 1 }),
  row({ sessionId: 'b', title: 'Release notes', agent: 'codex', workspaceName: 'docs', updatedAt: 3 }),
  row({ sessionId: 'c', title: 'Refactor', workspaceName: 'web', branch: 'feature/login', updatedAt: 2 })
]

test('empty query lists everything newest first', () => {
  assert.deepEqual(filterSessions(rows, '  ').map((r) => r.sessionId), ['b', 'c', 'a'])
})

test('matches title, agent, workspace and branch, case-insensitive', () => {
  assert.deepEqual(filterSessions(rows, 'LOGIN').map((r) => r.sessionId), ['c', 'a'])
  assert.deepEqual(filterSessions(rows, 'codex').map((r) => r.sessionId), ['b'])
  assert.deepEqual(filterSessions(rows, 'docs').map((r) => r.sessionId), ['b'])
})

test('every term must match', () => {
  assert.deepEqual(filterSessions(rows, 'web main').map((r) => r.sessionId), ['a'])
  assert.deepEqual(filterSessions(rows, 'web codex'), [])
})
