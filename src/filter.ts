import type { SessionRow } from './protocol'

function fields(row: SessionRow): string[] {
  return [row.tabName ?? '', row.workspaceName ?? '', row.title, row.agent, row.branch ?? ''].map((f) =>
    f.toLowerCase().replace(/\s+/g, ' ')
  )
}

/**
 * Searches the tab name, workspace name, title, agent and branch, case-insensitive; newest first.
 * When some row holds the whole query as a phrase ("api b" in "API B"), only those rows are
 * kept; otherwise every whitespace-separated term must appear somewhere in the row.
 */
export function filterSessions(rows: readonly SessionRow[], query: string): SessionRow[] {
  const phrase = query.toLowerCase().replace(/\s+/g, ' ').trim()
  let matches: SessionRow[]
  if (!phrase) {
    matches = [...rows]
  } else {
    matches = rows.filter((row) => fields(row).some((f) => f.includes(phrase)))
    if (!matches.length) {
      const terms = phrase.split(' ')
      matches = rows.filter((row) => {
        const hay = fields(row).join('\n')
        return terms.every((term) => hay.includes(term))
      })
    }
  }
  return matches.sort((a, b) => b.updatedAt - a.updatedAt)
}
