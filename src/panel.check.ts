import { defineCheck } from 'orca/testing'

const now = Date.now()
const sessions = {
  sessions: [
    { sessionId: 's1', agent: 'claude', title: 'Fix login redirect', workspaceId: 'w2', hostId: 'local', branch: 'main', createdAt: 1, updatedAt: now - 60_000, messageCount: 4, totalTokens: 100, running: true },
    { sessionId: 's2', agent: 'codex', title: 'Release notes pass', workspaceId: 'w3', hostId: 'local', branch: 'docs/notes', createdAt: 1, updatedAt: now - 3_600_000, messageCount: 2, totalTokens: 50, running: false }
  ],
  truncated: false
}
const status = { state: 'active', unread: false, terminalCount: 1, lastActivityAt: null }
const workspaces = {
  workspaces: [
    { id: 'w1', kind: 'worktree', name: 'here', path: '/w1', branch: 'main', hostId: 'local', status },
    { id: 'w2', kind: 'worktree', name: 'web', path: '/w2', branch: 'main', hostId: 'local', status },
    { id: 'w3', kind: 'worktree', name: 'docs', path: '/w3', branch: 'docs/notes', hostId: 'local', status: { ...status, terminalCount: 0 } }
  ],
  truncated: false
}

export default defineCheck({
  empty: { results: { 'agent.listSessions': { sessions: [], truncated: false }, 'workspace.list': workspaces, 'agents.list': { agents: [] } } },
  sessions: {
    results: {
      'agent.listSessions': sessions,
      'workspace.list': workspaces,
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'here', terminals: [] },
      'agents.list': { agents: [{ terminalId: 't1', title: 'Claude', agent: 'claude', state: 'working', stateStartedAt: 0, sessionId: 's1' }] }
    }
  }
})
