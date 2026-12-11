// Orca's GUI chat agents, through the `orca agent` CLI: the plugin host API has no chat calls.
// Every value goes in as one `--flag=value` argv element (execFile, no shell), so a prompt or id
// that starts with "-" is never read as a flag.
import { parseEnvelope, runCli } from './cli'
import type { AgentState } from './watch'

const PREFIX = 'orca_session_id:'

/** One entry of `orca agent list --json`. */
export type ListedAgent = {
  orcaSessionId: string
  kind: 'chat' | 'terminal'
  agent: string
  state: AgentState
  worktreeId: string
  workspace: string
  title: string | null
  updatedAt: number
}

export type ChatPlace = { orcaSessionId: string; kind: 'chat' | 'terminal'; state: AgentState }

export type WaitResult = {
  status: 'done' | 'timed_out' | 'unproven' | 'fenced' | 'refused' | string
  outcome?: string
  /** On `timed_out`: the turn is waiting for a person to answer a permission request or question. */
  blockedOn?: string
}

type ReadEntry =
  | { kind: 'message'; role: string; text: string }
  | { kind: 'tool'; name: string; state?: string }
  | { kind: string; [key: string]: unknown }

/** Chat agents open in Orca on this host. */
export async function listChats(): Promise<ListedAgent[]> {
  const out = await runCli(['agent', 'list', '--json'])
  const agents = parseEnvelope<{ agents?: ListedAgent[] }>(out, 'agent list')?.agents ?? []
  return agents.filter((a) => a.kind === 'chat')
}

/** Where a chat is now and its state; null when Orca no longer has it open. */
export async function showChat(orcaSessionId: string): Promise<ChatPlace | null> {
  const out = await runCli(['agent', 'show', `--id=${PREFIX}${orcaSessionId}`, '--json'])
  const places = parseEnvelope<{ places?: ChatPlace[] }>(out, 'agent show')?.places ?? []
  return places.find((p) => p.kind === 'chat') ?? null
}

/** Sends a message to a chat; resolves with the request id to wait on. Never steers (`--now`). */
export async function sendToChat(orcaSessionId: string, text: string): Promise<string> {
  const out = await runCli(['agent', 'send', `--id=${PREFIX}${orcaSessionId}`, `--text=${text}`, '--json'])
  const result = parseEnvelope<{ status?: string; receipt?: { requestId?: string } }>(out, 'agent send')
  const requestId = result?.receipt?.requestId
  if (result?.status !== 'accepted' || !requestId) throw new Error('Orca did not accept the message for that chat.')
  return requestId
}

/** Waits up to `seconds` for the turn that took the message to end. */
export async function waitForTurn(requestId: string, seconds: number): Promise<WaitResult> {
  const out = await runCli(['agent', 'wait', `--request-id=${requestId}`, `--timeout=${seconds}`, '--json'], {
    // The CLI answers just after its own deadline.
    timeoutMs: (seconds + 20) * 1000
  })
  return parseEnvelope<WaitResult>(out, 'agent wait') ?? { status: 'unproven' }
}

/** Maps a wait result onto the agent states the watch loop understands. */
export function waitState(result: WaitResult): AgentState {
  if (result.status === 'timed_out') return result.blockedOn ? 'blocked' : 'working'
  return 'done'
}

/** The newest conversation entries as readable lines: "› " for the person, "• " for the agent. */
export function conversationLines(entries: readonly ReadEntry[], max = 80): string[] {
  const lines: string[] = []
  for (const entry of entries) {
    if (entry.kind === 'message' && typeof entry.text === 'string') {
      const mark = entry.role === 'user' ? '›' : '•'
      entry.text.split('\n').forEach((line, i) => lines.push(i === 0 ? `${mark} ${line}` : `  ${line}`))
      lines.push('')
    } else if (entry.kind === 'tool' && typeof entry.name === 'string') {
      lines.push(`  ↳ ${entry.name}${typeof entry.state === 'string' ? ` (${entry.state})` : ''}`)
    }
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.slice(-max)
}

/** What a chat said lately, and the state its history records for the latest turn. */
export async function readChat(orcaSessionId: string, limit = 30): Promise<{ lines: string[]; state: AgentState | null }> {
  const out = await runCli(['agent', 'read', `--id=${PREFIX}${orcaSessionId}`, `--limit=${limit}`, '--json'])
  const result = parseEnvelope<{ entries?: ReadEntry[]; state?: AgentState }>(out, 'agent read')
  return { lines: conversationLines(result?.entries ?? []), state: result?.state ?? null }
}
