# Agent instructions: Session Peek

An Orca plugin: a sidebar panel plus a Node worker. Read `README.md` for what it does. This file is what an agent needs to install, verify and change it safely.

## Hard rules

1. **Never approve the plugin yourself.** Loading it stops with `approval_required` and prints a fingerprint. Show the person the access it asks for and the command with `--approve <fingerprint>`; the person runs it. This applies again whenever capabilities, commands or shortcuts change.
2. **Never send a prompt into a live terminal or chat while testing.** `peek.send` types into a real agent session or posts to a real chat, usually someone's live work. Test sending only through `orca plugin test` (mock host and stubbed CLI). Read-only live checks are fine: `sessions.list`, `sessions.fulltext`, `peek.read`, and the CLI's `orca agent list | show | read`. Never run `orca agent send` against a real chat.
3. **Do not add capabilities** without the person agreeing: each one changes what they must approve.

## Install

```sh
cd <path-to>/orca-session-peek
orca plugin validate . --json                # must exit 0
orca plugin dev load "$PWD" --json           # exits 3: approval_required, prints the fingerprint
```

Stop there. Hand the person the `command` from the error's `data` (it ends in `--approve <fingerprint>`) and the capability list from `orca plugin inspect . --json`.

After they approve, code-only edits in the folder hot-load without asking again.

## Verify the install

```sh
orca plugin list --json            # local.session-peek: status "running", needsReconsent false
orca plugin dev request . sessions.list --json
```

`sessions.list` returns every session from history plus open Orca chats. Live rows have `kind` `terminal` (with a `terminalId`) or `chat` (its `sessionId` is the Orca session id), a `state` and a `tabName`. If none have a `terminalId`, check `orca plugin logs local.session-peek --json` for refused `agents.list` calls.

## Change it

```sh
npx -p typescript tsc -p .         # type-check (typings in .orca/types, written by `orca plugin types .`)
orca plugin test . --json          # unit tests, mock host, nothing reaches Orca
orca plugin check . --json         # renders the panel per src/panel.check.ts scenario
orca plugin dev reload . --json    # pick up a manifest change; exit 3 means it needs approval again (rule 1)
```

Layout:

| File | Holds |
|---|---|
| `src/worker.ts` | Request handlers: list, full-text search, read, send |
| `src/watch.ts` | Read-until-idle loop and reply trimming |
| `src/rules.ts` | When a send is refused |
| `src/labels.ts`, `src/filter.ts` | Row labels, grouping, search |
| `src/cli.ts` | Calls to the `orca` CLI (`search`, `terminal list`, `plugin open`) |
| `src/chat.ts` | Chat agents via `orca agent list / show / send / wait / read` |
| `src/panel.tsx` | The panel |
| `src/protocol.ts` | Panel and worker contract |

Keep test fixtures generic: no real session ids, paths, project or client names.
