# Session Peek

An Orca plugin for a quick look at another agent session without leaving the one you are in.

- **Search** every session in Orca's Agent Session History (Claude, Codex and the rest), grouped by workspace, live sessions first. Each row reads like Orca's sidebar: the tab name in bold ("DESK", "API A"), then the workspace name and agent, then the session title. The box matches tab name, workspace name, title, agent and branch; a query that appears as a phrase ("api b") keeps only rows holding that phrase.
- **Full text** (switch in the panel): searches session contents with `orca search` as you type (3+ characters).
- **Prompt a live session.** Pick a session that runs in an Orca terminal: the panel shows its newest output and a prompt box. Send types the prompt into that terminal and presses Enter. Nothing is resumed and no tab opens; sessions that are not running cannot be picked.
- **Read the reply** in the panel. It re-reads the terminal every 1.5 s until the agent stops working (done, or waiting on a person), for at most 10 minutes. Send a follow-up from the same box.
- **Guards.** A send is refused while the agent is mid-turn unless you tick "Send anyway". Sessions in the workspace you opened the panel from are never prompted, in case one is your own.

## Shortcut

`Cmd+Shift+P` (`Ctrl+Shift+P` on Linux and Windows), or the palette command **Session Peek: Search Sessions**. Both show the panel in the right sidebar. The panel's own icon in the right sidebar works too.

## Access it asks for

All of these are approved together when the plugin is enabled.

| Capability | Used for |
|---|---|
| `history:read` | List past sessions (`agent.listSessions`) |
| `workspace:read` | Workspaces and their names, the focused workspace |
| `agent:read` | Which terminal runs which session, and its state (`agents.list`) |
| `terminal:send` | Type the prompt and press Enter (`terminal.sendText`) |
| `terminal:read` | Read the reply (`terminal.read`) |

It is a `trusted-worker` plugin: the worker is a Node process with your user's access. It runs the Orca CLI (`/Applications/Orca.app/Contents/Resources/bin/orca`, or `$ORCA_CLI`) for full-text search, to read tab names (`orca terminal list --include-visual-layouts`; the plugin API reports only pane titles) and to show the panel. It never starts, resumes or closes a session.

## Install

```sh
orca plugin dev load <path-to>/orca-session-peek --json
```

The first run stops with `approval_required` and prints the fingerprint. Check the access list, then run it again with `--approve <fingerprint>`.

## Develop

```sh
npx -p typescript tsc -p .
orca plugin test . --json
orca plugin check . --json
orca plugin dev watch . --check
```

## Known limits

- **Sidebar panel, not a floating overlay.** Orca plugins cannot draw a floating window.
- **No self-send guard.** Orca's API does not say which terminal is focused, so the panel can't tell your own session from its neighbours. Any live session can be prompted, including the one you're in; only a mid-turn agent needs "Send anyway".
- **Output is the terminal's text.** The reply is the newest 80 lines after the prompt's echo, with the agent's interface drawn as text.
- **The shortcut runs a CLI command.** The plugin API cannot open a panel, so the command runs `orca plugin open local.session-peek --panel peek`. Under another install key the shortcut fails; open the panel from the sidebar instead.
- **Other machines.** History and full-text search cover this machine only.
