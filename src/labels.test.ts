import { assert, test } from 'orca/testing'
import { cleanTabTitle, groupSessions, rowLabels } from './labels'
import type { SessionRow } from './protocol'

const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 's', agent: 'claude', title: 'Session title', workspaceId: null, workspaceName: null,
  workspaceKind: null, tabName: null, branch: null, updatedAt: 0, kind: null, terminalId: null,
  terminalWorkspaceId: null, state: null, ...over
})

test('cleanTabTitle cuts at the first " - " and trims', () => {
  assert.equal(cleanTabTitle('DESK - Main session - more'), 'DESK')
  assert.equal(cleanTabTitle('  API A  '), 'API A')
  assert.equal(cleanTabTitle('half-done-thing'), 'half-done-thing') // no spaces round the dash
  assert.equal(cleanTabTitle(''), null)
  assert.equal(cleanTabTitle(null), null)
})

test('a live row reads tab / workspace · agent / title; folder or HEAD drops the branch', () => {
  const desk = row({ tabName: 'DESK', workspaceName: 'My Project', workspaceKind: 'folder', branch: 'main', title: 'Refactor auth middleware' })
  assert.deepEqual(rowLabels(desk), { primary: 'DESK', secondary: 'My Project · claude', tertiary: 'Refactor auth middleware' })
  const head = row({ tabName: 'X', workspaceName: 'web', workspaceKind: 'worktree', branch: 'HEAD' })
  assert.equal(rowLabels(head).secondary, 'web · claude')
  const branch = row({ tabName: 'X', workspaceName: 'web', workspaceKind: 'worktree', branch: 'feature/a' })
  assert.equal(rowLabels(branch).secondary, 'web · claude · feature/a')
})

test('a row with no terminal leads with its session title', () => {
  assert.deepEqual(rowLabels(row({ workspaceName: 'web', title: '' })), { primary: '(untitled)', secondary: 'web · claude', tertiary: null })
})

test('groups by workspace: live groups first, live rows first, then newest', () => {
  const rows = [
    row({ sessionId: 'old-live', workspaceName: 'My Project', terminalWorkspaceId: 'root', kind: 'terminal', terminalId: 't1', updatedAt: 1 }),
    row({ sessionId: 'new-dead', workspaceName: 'My Project', workspaceId: 'root', updatedAt: 9 }),
    row({ sessionId: 'web-dead', workspaceName: 'web', workspaceId: 'web', updatedAt: 50 }),
    row({ sessionId: 'new-live', workspaceName: 'My Project', terminalWorkspaceId: 'root', kind: 'terminal', terminalId: 't2', updatedAt: 5 })
  ]
  const groups = groupSessions(rows)
  assert.deepEqual(groups.map((g) => g.label), ['My Project', 'web'])
  assert.deepEqual(groups[0].rows.map((r) => r.sessionId), ['new-live', 'old-live', 'new-dead'])
})

test('a chat whose tab name equals its title shows it once', () => {
  const chat = row({ kind: 'chat', tabName: 'Overview', title: 'Overview', workspaceName: 'My Project', workspaceKind: 'folder' })
  assert.deepEqual(rowLabels(chat), { primary: 'Overview', secondary: 'My Project · claude', tertiary: null })
})

test('open chats count as live when grouping', () => {
  const groups = groupSessions([
    row({ sessionId: 'dead', workspaceName: 'web', workspaceId: 'web', updatedAt: 50 }),
    row({ sessionId: 'chat', kind: 'chat', workspaceName: 'docs', terminalWorkspaceId: 'docs', updatedAt: 1 })
  ])
  assert.deepEqual(groups.map((g) => g.label), ['docs', 'web'])
})
