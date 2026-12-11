import { defineCheck } from 'orca/testing'

const sessions = {
  sessions: [
    { sessionId: 's1', agent: 'claude', title: 'Fix login redirect', workspaceId: 'w1', hostId: 'local', branch: 'main', createdAt: 1, updatedAt: Date.now() - 60_000, messageCount: 4, totalTokens: 100, running: true },
    { sessionId: 's2', agent: 'codex', title: 'Release notes pass', workspaceId: 'w2', hostId: 'local', branch: 'docs/notes', createdAt: 1, updatedAt: Date.now() - 3_600_000, messageCount: 2, totalTokens: 50, running: false }
  ],
  truncated: false
}
const workspaces = {
  workspaces: [
    { id: 'w1', kind: 'worktree', name: 'web', path: '/w1', branch: 'main', hostId: 'local' },
    { id: 'w2', kind: 'worktree', name: 'docs', path: '/w2', branch: 'docs/notes', hostId: 'local' }
  ],
  truncated: false
}

export default defineCheck({
  empty: { results: { 'agent.listSessions': { sessions: [], truncated: false }, 'workspace.list': workspaces } },
  sessions: { results: { 'agent.listSessions': sessions, 'workspace.list': workspaces } },
  withPeek: {
    results: {
      'agent.listSessions': sessions,
      'workspace.list': workspaces,
      'terminal.list': { terminals: [{ id: 't1' }], truncated: false }
    },
    storage: {
      peeks: [{ terminalId: 't1', sessionId: 's2', agent: 'codex', title: 'Release notes pass', workspaceId: 'w1', owned: true, returnWorkspaceId: 'w1', openedAt: 0 }]
    }
  }
})
