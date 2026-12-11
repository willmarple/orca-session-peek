# Session Peek

An Orca plugin for a quick look at another agent session without leaving the one you are in.

- **Search** every session in Orca's Agent Session History (Claude, Codex and the rest). The list filters as you type on title, agent, workspace and branch, newest first, and shows when each was last active and whether it is running.
- **Full text** (switch in the panel): press Enter to search session contents with `orca search`.
- **Open** a result: it resumes in the workspace you have focused and takes focus. If the session already runs in an Orca terminal, that terminal is focused instead of starting a second copy.
- **Close** it from the panel's "Open peeks" list. Focus goes back to the workspace you started from. A session that was already running before the peek is never closed; its button says "Done" and only removes it from the list.

## Shortcut

`Cmd+Shift+P` (`Ctrl+Shift+P` on Linux and Windows), or the palette command **Session Peek: Search Sessions**. Both show the panel in the right sidebar. The panel's own icon in the right sidebar works too.

## Access it asks for

All of these are approved together when the plugin is enabled.

| Capability | Used for |
|---|---|
| `history:read` | List past sessions (`agent.listSessions`) |
| `agent:launch` | Resume a session (`agent.resume`) |
| `workspace:read` | Focused workspace, workspace names, whether a peek terminal still exists |
| `workspace:write` | Focus the peek terminal, switch back to the original workspace |
| `terminal:send` | Close a peek terminal (`terminal.close`). The capability also allows typing into terminals; this plugin never does |
| `storage:own` | Remember open peeks across worker restarts |

It is a `trusted-worker` plugin: the worker is a Node process with your user's access. It runs the Orca CLI (`/Applications/Orca.app/Contents/Resources/bin/orca`, or `$ORCA_CLI`) for full-text search and to show the panel.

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
- **Focus goes back to the workspace, not the exact terminal.** Orca's API does not say which terminal was focused, so closing a peek returns to the original workspace and Orca picks the pane.
- **The shortcut runs a CLI command.** The plugin API cannot open a panel, so the command runs `orca plugin open local.session-peek --panel peek`. If the plugin is installed under another key, such as from a Git URL, the shortcut fails; open the panel from the sidebar instead.
- **Agents.** Only agents that `agent.resume` accepts can be opened. Others show an error.
- **Other machines.** History and full-text search cover this machine only.
