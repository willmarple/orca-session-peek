// Session Peek panel: search sessions, open one in the focused workspace, close it again.
import {
  atom,
  Badge,
  Button,
  Callout,
  derived,
  EmptyState,
  Heading,
  Input,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Switch,
  Text,
  type PanelContext
} from 'orca'
import { filterSessions } from './filter'
import type { Peek, SessionRow } from './protocol'

const SHOWN = 100

const sessions = atom<SessionRow[] | null>(null)
const truncated = atom(false)
const query = atom('query', '')
const fullTextOn = atom('fullText', false, { persist: 'plugin' })
const fullTextHits = atom<SessionRow[] | null>(null)
const busy = atom(false)
const message = atom<{ tone: 'neutral' | 'danger'; text: string } | null>(null)
const peeks = atom<Peek[]>([])

const visible = derived(() => {
  if (read(fullTextOn)) return read(fullTextHits) ?? []
  return filterSessions(read(sessions) ?? [], read(query))
})

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function refresh(): Promise<void> {
  try {
    const answer = await plugin.request('sessions.list')
    set(sessions, answer.sessions)
    set(truncated, answer.truncated)
  } catch (error) {
    set(sessions, [])
    set(message, { tone: 'danger', text: `Could not list sessions: ${errorText(error)}` })
  }
}

async function runFullText(text: string): Promise<void> {
  if (!text.trim()) {
    set(fullTextHits, null)
    return
  }
  set(busy, true)
  try {
    const answer = await plugin.request('sessions.fulltext', { query: text })
    set(fullTextHits, answer.sessions)
    set(message, answer.ok ? null : { tone: 'danger', text: `Full-text search failed: ${answer.error}` })
  } catch (error) {
    set(message, { tone: 'danger', text: `Full-text search failed: ${errorText(error)}` })
  } finally {
    set(busy, false)
  }
}

async function open(row: SessionRow): Promise<void> {
  set(busy, true)
  try {
    const answer = await plugin.request('peek.open', {
      sessionId: row.sessionId,
      agent: row.agent,
      title: row.title
    })
    set(message, { tone: 'neutral', text: `${answer.note}: ${row.title}` })
  } catch (error) {
    set(message, { tone: 'danger', text: `Could not open: ${errorText(error)}` })
  } finally {
    set(busy, false)
  }
}

async function close(peek: Peek): Promise<void> {
  try {
    const answer = await plugin.request('peek.close', { terminalId: peek.terminalId })
    set(message, { tone: 'neutral', text: `${answer.note}: ${peek.title}` })
  } catch (error) {
    set(message, { tone: 'danger', text: `Could not close: ${errorText(error)}` })
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('peeks.changed', (payload) => set(peeks, payload.peeks)))
  void refresh()
  void plugin
    .request('peeks.list')
    .then((answer) => set(peeks, answer.peeks))
    .catch(() => undefined)
}

function SessionItem(row: SessionRow) {
  const where = [row.agent, row.workspaceName, row.branch].filter(Boolean).join(' · ')
  return (
    <ListItem key={row.sessionId} title={row.title || '(untitled)'} icon="agent" onPress={() => open(row)}>
      <Row gap="xs" wrap>
        <Text muted size="xs" truncate>
          {where}
        </Text>
        <RelativeTime at={row.updatedAt} format="short" muted />
        {row.running ? <Badge tone="success">running</Badge> : null}
      </Row>
      {row.snippet ? (
        <Text muted size="xs" truncate>
          {row.snippet}
        </Text>
      ) : null}
    </ListItem>
  )
}

function PeekItem(peek: Peek) {
  return (
    <Row key={peek.terminalId} justify="between" gap="sm">
      <Stack gap="none">
        <Text size="sm" truncate>
          {peek.title || peek.sessionId}
        </Text>
        <Text muted size="xs">
          {peek.agent} · {peek.owned ? 'opened by peek' : 'was already running'}
        </Text>
      </Stack>
      <Button size="sm" variant="outline" icon={peek.owned ? 'close' : 'next'} onPress={() => close(peek)}>
        {peek.owned ? 'Close' : 'Done'}
      </Button>
    </Row>
  )
}

export default function Panel() {
  const all = read(sessions)
  const rows = read(visible)
  const open = read(peeks)
  const note = read(message)
  const ft = read(fullTextOn)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Session Peek</Heading>
        <Button size="sm" variant="ghost" icon="refresh" onPress={refresh}>
          Refresh
        </Button>
      </Row>

      {open.length ? (
        <Stack gap="sm">
          <Text weight="semibold" size="sm">
            Open peeks
          </Text>
          {open.map(PeekItem)}
        </Stack>
      ) : null}

      <Input
        label="Search sessions"
        labelHidden
        type="search"
        placeholder={ft ? 'Full text: press Enter to search' : 'Filter by title, agent, workspace, branch'}
        value={read(query)}
        onChange={(value) => set(query, value)}
        onSubmit={(value) => (ft ? runFullText(value) : undefined)}
      />
      <Switch
        label="Search full text (orca search)"
        checked={ft}
        onChange={(checked) => {
          set(fullTextOn, checked)
          set(fullTextHits, null)
          if (checked) void runFullText(read(query))
        }}
      />

      {note ? (
        <Callout tone={note.tone === 'danger' ? 'danger' : 'neutral'}>
          <Text size="sm">{note.text}</Text>
        </Callout>
      ) : null}
      {read(busy) ? <Spinner label="Working" /> : null}

      {all === null ? (
        <Spinner label="Loading sessions" />
      ) : rows.length === 0 ? (
        <EmptyState icon="search" title="No sessions match" />
      ) : (
        <List label="Sessions">{rows.slice(0, SHOWN).map(SessionItem)}</List>
      )}
      <Text muted size="xs">
        {rows.length > SHOWN ? `Showing ${SHOWN} of ${rows.length}. ` : ''}
        {read(truncated) ? 'Orca returned a partial history. ' : ''}
        Opens in the focused workspace.
      </Text>
    </Stack>
  )
}
