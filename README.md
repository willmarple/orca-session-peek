# Session Peek

An [Orca](https://github.com/stablyai/orca) plugin for prompting another agent session without leaving the one you are in. Search all your agent sessions from a sidebar panel, pick one that is open in an Orca terminal or an Orca chat tab, type a prompt, and read its reply in the panel.

## What it does

- **Search.** Lists every session in Orca's Agent Session History (Claude Code, Codex and the other agents Orca tracks) plus every open Orca chat, grouped by workspace with live sessions first. Live rows carry a **terminal** or **chat** badge and their state. Each row reads the way Orca's sidebar does:

  ```
  DESK                          ← the terminal tab's name, cut at " - "
  My Project · claude           ← workspace name and agent (plus the branch, for worktrees)
  Refactor auth middleware      ← the session's title
  ```

  The search box matches tab name, workspace name, title, agent and branch. If some row holds the whole query as a phrase ("api b" in "API B"), only those rows are shown; otherwise every word must match.
- **Full text.** A switch searches the contents of sessions with `orca search`, as you type (3 or more characters).
- **Send.** Pick a live session: the panel shows its newest output and a prompt box.
  - **Terminal:** Send types the prompt into the session's existing terminal and presses Enter.
  - **Chat:** Send hands the message to the chat with `orca agent send` (queued behind a running turn, never steering it).

  Nothing is started, resumed or closed, and no tab opens. Sessions not open in Orca are marked "not running" and cannot be picked.
- **Read the reply.** For a terminal, the panel re-reads the screen every 1.5 seconds until the agent stops working (finished, or waiting for a person). For a chat, it waits on the turn with `orca agent wait` (30 seconds at a time) and shows the conversation from `orca agent read`. Either way it stops after 10 minutes. Send a follow-up from the same box.
- **"Send anyway".** While the agent is mid-turn, or showing a question or permission prompt (where your text would be the answer), Send is disabled until you tick **Send anyway**. The worker checks again just before sending, and refuses if the terminal now runs a different session or no agent.

## Requirements

- Orca desktop 1.4.259 or newer (`engines.orca` in the manifest). Built and tested on Orca 1.4.304, plugin host API 1.10. On host API 1.9, live sessions are found only in the focused workspace.
- The `orca` CLI. The worker looks for `$ORCA_CLI`, then `/Applications/Orca.app/Contents/Resources/bin/orca`, then `~/Applications/Orca.app/...`, then `orca` on `PATH`. Without it, full-text search, tab names and the shortcut do not work; the rest does.
- macOS is what it was built on. Other platforms need `ORCA_CLI` or `orca` on `PATH`.

## Install

```sh
git clone https://github.com/willmarple/orca-session-peek.git
cd orca-session-peek
orca plugin dev load "$PWD" --json
```

The first load stops with `approval_required` and prints what the plugin would be granted plus a command ending in `--approve <fingerprint>`. Read the access list, then run that command. Orca asks again only when the plugin's capabilities, commands or shortcuts change.

## Access it asks for

It is a `trusted-worker` plugin: the worker runs as a Node.js process with your user's access to the machine.

| Capability | Why |
|---|---|
| `history:read` | List past sessions (`agent.listSessions`) |
| `workspace:read` | Workspace names and kinds (`workspace.list`) |
| `agent:read` | Which terminal runs which session, and whether it is working (`agents.list`) |
| `terminal:send` | Type the prompt and press Enter (`terminal.sendText`) |
| `terminal:read` | Read the reply (`terminal.read`) |

The worker also runs the `orca` CLI, because the plugin API has no calls for these: `orca search` for full text, `orca terminal list --include-visual-layouts` for tab names (the plugin API reports only pane titles), `orca agent list | show | send | wait | read` for chats, and `orca plugin open` for the shortcut. Every value goes in as one `--flag=value` argument with no shell, so a prompt or query starting with `-` is never read as a flag. Sending to a chat needs no capability: it goes through the CLI, which acts as you.

## Usage

1. Press **Cmd+Shift+P** (Ctrl+Shift+P on Linux and Windows), or run **Session Peek: Search Sessions** from the palette. The panel opens in the right sidebar.
2. Type to filter, or turn on **Search full text**.
3. Pick a live session. Its newest output appears.
4. Type a prompt and press **Send**. If the agent is busy or showing a prompt, tick **Send anyway** first. Watch the reply arrive; send a follow-up when it finishes.
5. **Back** returns to the list.

## Known limits

- **Sidebar panel, not a floating window.** Orca plugins cannot draw overlays.
- **Terminal output is screen text.** The reply is the newest 80 lines from the last line that echoes the prompt's first 40 characters, including the agent's interface drawn as text. If the echo is not found (a wrapped or slash-command prompt), you see the newest 80 lines.
- **Multi-line prompts** are typed into terminals as-is; how an agent treats the newlines is up to its interface.
- **Chats show their own title** as the tab name; a chat on another Orca host is not listed.
- **A new chat appears after its first message.** Orca lists a chat tab as an agent only once it has started, so send a fresh chat one message in Orca before looking for it here.
- **The watch keeps polling with the panel closed**, until the reply settles or the 10-minute limit.
- **No guard against prompting your own session.** Orca does not tell a plugin which terminal is focused. Picking the session you are typing in sends to it.
- **The shortcut runs a CLI command.** The plugin API cannot open a panel, so the command runs `orca plugin open local.session-peek --panel peek`. Installed under another key (for example from the plugin catalog), the shortcut fails; open the panel from the sidebar.
- **This machine only.** History and full-text search cover the local Orca host.

## Development

```sh
orca plugin types .                 # writes .orca/types for TypeScript
npx -p typescript tsc -p .          # type-check
orca plugin test . --json           # unit tests against a mock host
orca plugin validate . --json       # manifest and host-call check
orca plugin check . --json          # renders the panel per src/panel.check.ts scenario
orca plugin dev reload . --json     # reload a loaded folder after a manifest change
orca plugin logs local.session-peek --json
```

There is no build step: Orca transpiles the `.ts` and `.tsx` files when it loads them. Agents working on this repo: read [AGENTS.md](AGENTS.md).

## License

MIT. See [LICENSE](LICENSE).
