// How a session row reads in the panel, and how rows group. Pure, shared by worker and panel.
import type { SessionRow } from './protocol'

/** A tab name cut at its first " - " ("DESK - Main session" -> "DESK"), trimmed. */
export function cleanTabTitle(title: string | null | undefined): string | null {
  const cut = (title ?? '').split(' - ')[0].trim()
  return cut || null
}

export type RowLabels = { primary: string; secondary: string; tertiary: string | null }

/**
 * Line 1: the tab name (or the session title when no terminal runs it).
 * Line 2: workspace display name and agent, plus the branch unless it is HEAD or the workspace a folder.
 * Line 3: the session title, when line 1 is the tab name.
 */
export function rowLabels(row: SessionRow): RowLabels {
  const title = row.title || '(untitled)'
  const showBranch = row.branch && row.branch !== 'HEAD' && row.workspaceKind !== 'folder'
  const secondary = [row.workspaceName, row.agent, showBranch ? row.branch : null].filter(Boolean).join(' · ')
  // A chat's tab name is often its title: show it once.
  return row.tabName && row.tabName !== title
    ? { primary: row.tabName, secondary, tertiary: title }
    : { primary: row.tabName ?? title, secondary, tertiary: null }
}

export type SessionGroup = { key: string; label: string; rows: SessionRow[] }

/** By workspace; groups holding a live session first, then by newest activity. Live first inside. */
export function groupSessions(rows: readonly SessionRow[]): SessionGroup[] {
  const groups = new Map<string, SessionGroup>()
  for (const row of rows) {
    const key = row.terminalWorkspaceId ?? row.workspaceId ?? row.workspaceName ?? ''
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, label: row.workspaceName ?? 'No workspace', rows: [] }))
    group.rows.push(row)
  }
  const live = (r: SessionRow) => (r.kind ? 1 : 0)
  for (const group of groups.values()) {
    group.rows.sort((a, b) => live(b) - live(a) || b.updatedAt - a.updatedAt)
  }
  const rank = (g: SessionGroup) => [live(g.rows[0]), g.rows[0].updatedAt]
  return [...groups.values()].sort((a, b) => {
    const [la, ua] = rank(a)
    const [lb, ub] = rank(b)
    return lb - la || ub - ua
  })
}
