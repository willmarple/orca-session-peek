import type { SessionRow } from './protocol'

/**
 * Keeps rows where every whitespace-separated term appears (case-insensitive) in the title,
 * agent, workspace name or branch; newest first.
 */
export function filterSessions(rows: readonly SessionRow[], query: string): SessionRow[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = terms.length
    ? rows.filter((row) => {
        const hay = [row.title, row.agent, row.workspaceName ?? '', row.branch ?? '']
          .join('\n')
          .toLowerCase()
        return terms.every((term) => hay.includes(term))
      })
    : [...rows]
  return matches.sort((a, b) => b.updatedAt - a.updatedAt)
}
