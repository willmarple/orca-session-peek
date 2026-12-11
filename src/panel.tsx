// Session Peek panel: search sessions, pick a live one, prompt it and read its reply here.
import {
  atom,
  Badge,
  Button,
  Callout,
  Checkbox,
  CodeView,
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
  Textarea,
  type PanelContext
} from 'orca'
import { filterSessions } from './filter'
import { groupSessions, rowLabels } from './labels'
import { needsForce } from './rules'
import { rowTarget, targetKey, type SessionRow } from './protocol'
import type { WatchUpdate } from './watch'

/** Most session rows drawn at once. */
const SHOWN_ROWS = 100
const SEARCH_DEBOUNCE_MS = 300

const sessions = atom<SessionRow[] | null>(null)
const truncated = atom(false)
const query = atom('query', '')
const fullTextOn = atom('fullText', false, { persist: 'plugin' })
const fullTextHits = atom<SessionRow[] | null>(null)
const searching = atom(false)
let searchSeq = 0
let searchTimer: ReturnType<typeof setTimeout> | undefined
let refreshSeq = 0
let pickSeq = 0
const message = atom<{ tone: 'neutral' | 'danger' | 'warning'; text: string } | null>(null)

const selected = atom<SessionRow | null>(null)
const prompt = atom('prompt', '')
const force = atom(false)
const sending = atom(false)
const output = atom<WatchUpdate | null>(null)
/** Set when the worker refused a send with `conflict`, so "Send anyway" shows even on a stale row. */
const conflict = atom(false)

const visible = derived(() => {
  const hits = read(fullTextHits)
  if (read(fullTextOn) && hits) return hits
  return filterSessions(read(sessions) ?? [], read(query))
})

/** Live sessions first, then newest, so the cap never hides a live one behind old history. */
function liveFirst(rows: readonly SessionRow[]): SessionRow[] {
  return [...rows].sort((a, b) => Number(!!b.kind) - Number(!!a.kind) || b.updatedAt - a.updatedAt)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function refresh(): Promise<void> {
  const seq = ++refreshSeq
  try {
    const answer = await plugin.request('sessions.list')
    if (seq !== refreshSeq) return
    set(sessions, answer.sessions)
    set(truncated, answer.truncated)
    const current = read(selected)
    if (current) set(selected, answer.sessions.find((s) => s.sessionId === current.sessionId) ?? current)
  } catch (error) {
    if (seq !== refreshSeq) return
    // Keep the last good list rather than showing "No sessions match".
    if (read(sessions) === null) set(sessions, [])
    set(message, { tone: 'danger', text: `Could not list sessions: ${errorText(error)}` })
  }
}

/** Full-text search after typing pauses, so each keystroke does not run `orca search`. */
function scheduleFullText(text: string): void {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void runFullText(text), SEARCH_DEBOUNCE_MS)
}

async function runFullText(text: string): Promise<void> {
  const seq = ++searchSeq
  if (text.trim().length < 3) {
    set(fullTextHits, null)
    set(searching, false)
    return
  }
  set(searching, true)
  try {
    const answer = await plugin.request('sessions.fulltext', { query: text })
    if (seq !== searchSeq) return
    set(fullTextHits, answer.sessions)
    set(message, answer.ok ? null : { tone: 'danger', text: `Full-text search failed: ${answer.error}` })
  } catch (error) {
    if (seq === searchSeq) set(message, { tone: 'danger', text: `Full-text search failed: ${errorText(error)}` })
  } finally {
    if (seq === searchSeq) set(searching, false)
  }
}

async function pick(row: SessionRow): Promise<void> {
  const seq = ++pickSeq
  set(selected, row)
  set(force, false)
  set(conflict, false)
  set(output, null)
  set(message, null)
  const target = rowTarget(row)
  if (!target) return
  try {
    const answer = await plugin.request('peek.read', { target })
    if (seq !== pickSeq) return
    set(output, { lines: answer.lines, state: answer.state, phase: 'idle' })
  } catch (error) {
    if (seq === pickSeq) set(message, { tone: 'danger', text: `Could not read the session: ${errorText(error)}` })
  }
}

function back(): void {
  pickSeq++
  set(selected, null)
  set(output, null)
  set(conflict, false)
}

async function send(): Promise<void> {
  const row = read(selected)
  const text = read(prompt)
  const target = row ? rowTarget(row) : null
  if (!target || !text.trim()) return
  set(sending, true)
  try {
    await plugin.request('peek.send', { target, prompt: text, force: read(force) })
    set(prompt, '')
    set(force, false)
    set(conflict, false)
    set(message, null)
    set(output, { lines: read(output)?.lines ?? [], state: 'working', phase: 'running' })
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'conflict') set(conflict, true)
    set(message, { tone: code === 'conflict' ? 'warning' : 'danger', text: errorText(error) })
  } finally {
    set(sending, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('peek.output', (payload) => {
      const current = read(selected)
      const target = current ? rowTarget(current) : null
      if (!target || payload.key !== targetKey(target)) return
      set(output, { lines: payload.lines.length ? payload.lines : (read(output)?.lines ?? []), state: payload.state, phase: payload.phase })
      if (payload.phase !== 'running') void refresh()
    })
  )
  ctx.subscriptions.push({ dispose: () => searchTimer && clearTimeout(searchTimer) })
  void refresh()
}

function stateBadge(row: SessionRow) {
  if (!row.kind) return <Badge tone="neutral">not running</Badge>
  const tone = row.state === 'working' ? 'accent' : row.state === 'done' ? 'success' : 'warning'
  return (
    <Row gap="xs">
      <Badge tone="neutral">{row.kind}</Badge>
      <Badge tone={tone}>{row.state ?? 'live'}</Badge>
    </Row>
  )
}

function SessionItem(row: SessionRow) {
  const label = rowLabels(row)
  return (
    <ListItem key={row.sessionId} icon="agent" disabled={!row.kind} onPress={() => pick(row)}>
      <Row gap="xs" justify="between">
        <Text weight="semibold" truncate>
          {label.primary}
        </Text>
        {stateBadge(row)}
      </Row>
      <Row gap="xs" wrap>
        <Text size="sm" truncate>
          {label.secondary}
        </Text>
        <RelativeTime at={row.updatedAt} format="short" muted />
      </Row>
      {label.tertiary ? (
        <Text muted size="xs" truncate>
          {label.tertiary}
        </Text>
      ) : null}
      {row.snippet ? (
        <Text muted size="xs" truncate>
          {row.snippet}
        </Text>
      ) : null}
    </ListItem>
  )
}

function Conversation(row: SessionRow) {
  const out = read(output)
  // The freshest state wins: the watch, then the pick-time read, then the list row.
  const state = out?.state ?? row.state
  const confirm = read(conflict) || needsForce(state === 'gone' ? null : state)
  const phaseText =
    out?.phase === 'running' ? 'Waiting for the reply…'
    : out?.phase === 'timeout' ? 'Stopped watching at the time limit; the agent may still be working.'
    : out?.phase === 'gone' ? 'The terminal no longer runs this agent.'
    : out?.phase === 'error' ? 'Reading the terminal kept failing; stopped watching.'
    : null
  return (
    <Stack gap="sm">
      <Row justify="between">
        <Heading level={3}>{rowLabels(row).primary}</Heading>
        <Button size="sm" variant="ghost" icon="close" onPress={back}>
          Back
        </Button>
      </Row>
      <Row gap="xs">
        <Text muted size="xs">
          {rowLabels(row).secondary}
        </Text>
        {stateBadge(row)}
      </Row>
      {out && out.lines.length ? (
        <CodeView label="Newest output" code={out.lines.join('\n')} wrap maxHeight="lg" />
      ) : null}
      {phaseText ? (
        <Row gap="xs">
          {out?.phase === 'running' ? <Spinner label="Watching" labelHidden /> : null}
          <Text muted size="xs">{phaseText}</Text>
        </Row>
      ) : null}
      <Stack gap="xs">
        <Textarea
          label="Prompt"
          rows={3}
          placeholder={row.kind === 'chat' ? 'Sent to the chat' : "Typed into the session's terminal, then Enter"}
          value={read(prompt)}
          onChange={(value) => set(prompt, value)}
        />
        {confirm ? (
          <Checkbox
            label="Send anyway"
            description={row.kind === "chat" ? "The agent is mid-turn or showing a prompt; the message queues behind the turn or answers that prompt." : "The agent is mid-turn or showing a prompt; your text interrupts it or answers that prompt."}
            checked={read(force)}
            onChange={(checked) => set(force, checked)}
          />
        ) : null}
        <Row gap="xs">
          <Button
            icon="play"
            disabled={read(sending) || !read(prompt).trim() || (confirm && !read(force))}
            onPress={send}
          >
            Send
          </Button>
        </Row>
      </Stack>
    </Stack>
  )
}

export default function Panel() {
  const all = read(sessions)
  const rows = read(visible)
  const note = read(message)
  const ft = read(fullTextOn)
  const current = read(selected)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Session Peek</Heading>
        <Button size="sm" variant="ghost" icon="refresh" onPress={refresh}>
          Refresh
        </Button>
      </Row>

      {note ? (
        <Callout tone={note.tone}>
          <Text size="sm">{note.text}</Text>
        </Callout>
      ) : null}

      {current ? (
        Conversation(current)
      ) : (
        <Stack gap="sm">
          <Input
            label="Search sessions"
            labelHidden
            type="search"
            placeholder={ft ? 'Search session text (3+ characters)' : 'Filter by tab, workspace, title, agent, branch'}
            value={read(query)}
            onChange={(value) => {
              set(query, value)
              if (read(fullTextOn)) scheduleFullText(value)
            }}
            onSubmit={(value) => (read(fullTextOn) ? runFullText(value) : undefined)}
          />
          <Switch
            label="Search full text"
            checked={ft}
            onChange={(checked) => {
              set(fullTextOn, checked)
              set(fullTextHits, null)
              if (checked) void runFullText(read(query))
            }}
          />
          {read(searching) ? <Spinner label="Searching" /> : null}
          {all === null ? (
            <Spinner label="Loading sessions" />
          ) : rows.length === 0 ? (
            <EmptyState icon="search" title="No sessions match" />
          ) : (
            <Stack gap="sm">
              {groupSessions(liveFirst(rows).slice(0, SHOWN_ROWS)).map((group) => (
                <List key={group.key} label={group.label}>
                  {group.rows.map(SessionItem)}
                </List>
              ))}
            </Stack>
          )}
          <Text muted size="xs">
            {rows.length > SHOWN_ROWS ? `Showing ${SHOWN_ROWS} of ${rows.length}. ` : ''}
            {read(truncated) ? 'Orca returned a partial history. ' : ''}
            {ft && !read(fullTextHits) ? 'Type 3+ characters to search session text. ' : ''}
            Only sessions open in an Orca terminal or chat can be prompted.
          </Text>
        </Stack>
      )}
    </Stack>
  )
}
