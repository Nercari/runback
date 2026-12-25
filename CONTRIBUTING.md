# Contributing

Thanks for looking at this. Bug reports, questions and pull requests are all welcome. This page covers how the repo is laid out, how to run the tests, and what a good change looks like.

## Layout

```
addon/Runback/     the in-game addon (Lua 5.1, WoW API)
  Runback.lua        everything: strip, slots, chats, UI, slash commands
  Codec.lua             pixel-strip encoder, pure Lua, no WoW calls
  Inbox.lua             placeholder the bridge overwrites at runtime
  Runback.toc
bridge/               the companion process (Node.js, no runtime dependencies)
  bridge.js             I/O, processes, publishing
  protocol.js           pure functions: strip records, slot files, folders, dedup
  agents.js             one entry per agent (Claude, Codex, Grok): command line, prompt delivery, stream parser
  capture.ps1           screen capture and strip decoder (PowerShell)
  capture_x11.py        screen capture and strip decoder (Linux/X11)
  capture_mac.py        screen capture and strip decoder (macOS)
  install-slots.js      creates the slot addons and signal files
  supervisor.js         restarts bridge.js on crash; the `runback` command
  config.example.json   template setup.js copies to config.json
setup.js              one-shot installer
tests/                see below
tools/changelog.js    builds CHANGELOG.md from changes/ at release time
changes/              one release-note file per PR (see "Release notes" below)
docs/                 ARCHITECTURE.md, AGENTS.md, CONFIGURATION.md, INSTALL-WINDOWS.md
```

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. The two transports (pixels out, load-on-demand slots in) follow from three facts about the WoW sandbox, and most design choices make sense only in that light.

## Setting up for development

```powershell
git clone https://github.com/Nercari/runback
cd runback
npm install          # test tooling only: fengari (Lua VM) and luaparse
npm test
```

`npm test` runs the portable suite on every platform. The codec round-trip decodes through `capture.ps1` on Windows and through `capture_x11.py` (python3) elsewhere, and through `capture_mac.py` wherever python3 is installed. The CI workflow (`.github/workflows/test.yml`) holds the same full command for `windows-latest` and `ubuntu-latest`, but it runs only when started by hand (`workflow_dispatch`).

To try changes in the game, run `node setup.js` (it re-copies the addon into `Interface\AddOns\Runback`) and `/reload`. Bridge changes take effect on the next `npm start`.

## Tests

| Command | What it checks |
|---|---|
| `node tests/run_all.js` | What `npm test` runs. It runs `order_check.js`, then every `tests/**/*.test.js` and `tests/*_test.js` in one `node --test` run, then `codec_test.js`. A new test file is found by its name, so there is no list to edit (`codec_test.js` and `inject_test.js` run on their own). |
| `node tests/order_check.js` | Every Lua file listed in `Runback.toc` parses as Lua 5.1 and no top-level `local` is used before it is declared; a Lua file in the addon folder that the `.toc` does not list fails. |
| `node --test tests/addon_test.js` | The real addon in a Lua VM with a stub client (`tests/wow_stub.lua`): login, hello, a message decoded off the strip, a slot reply, Allow and its plain tool names, `/runback reset`, restore, chat commands, minimize, reload mode. |
| `node --test tests/bridge_test.js` | `bridge/protocol.js`: strip records, flags (including `agent=`), the SavedVariables outbox, folder resolution, permission rules, dedup and pruning. |
| `node --test tests/agents_test.js` | `bridge/agents.js`: the command line built for each agent and permission mode, the prompt delivery (stdin, prompt file, context block), a sample of each CLI's real stream (Claude stream-json, Codex `exec --json`, Grok streaming-json) read back into progress lines, session id, denials and reply, and the unwrapping of npm's Windows launchers. Also the real bridge with a fake Claude CLI: translation turns run tool-free in a session of their own. |
| `node --test tests/restore_test.js` | Slot files are valid Lua and read back field by field, including a restore bundle. |
| `node --test tests/map_test.js` | The map protocol in `protocol.js`: command validation and sanitizing, versioned application and budgets, ```` ```wowmap ```` blocks and map files, and the `map` table in slot files read back in a Lua VM. |
| `node --test tests/starter_guide_test.js` | The shipped starter guide `guides/starter-deathknell.json`: valid with nothing cleaned away, Horde, levels 1 to 5, a source, each quest accepted before it is done and turned in, no `/run`, `/script` or macro in any step. |
| `node --test tests/map_addon_test.js` | The real `Map.lua` (with `Runback.lua`) in a Lua VM: sync and versions, pin projection on zone and continent maps, the navigator's yards, bearing and auto-advance, herb/ore nodes filtered by skill, and `/runback map`. |
| `node --test tests/guide_channel_test.js` | The guide channel (backlog 67): `wowguide` blocks and guide files, validation (hostile input is not stored), `state.guides` and its limits, the versioned `guides` table in slot files, `WOW_AI_GUIDE_FILE` set on every run by the real bridge with a fake CLI, and one guide read back by the real `Guide.lua` and `Runback.lua`. |
| `node --test tests/plain_reply_test.js` | The real bridge with a fake Claude CLI: the "working" list has at most three plain phrases, a quoted combat-log line becomes one `Evidence:` line, and no `[bridge]` or map-layer line reaches the reply. |
| `node --test tests/forever/mentor_prompt_file_tools.test.js` | `bridge/forever/coach-files.js`: which files the coach may write and which commands it may run in the mentor folder, links and path forms included, and the hook as Claude runs it. |
| `node --test tests/tools/changelog.test.js` | `tools/changelog.js`: fragment parsing, the release build (entries, order, compare links), the release notes text, the CHANGELOG.md guard, and a real `npm version` run in a scratch repo. |
| `node tests/codec_test.js` | `Codec.lua` in a Lua VM, rendered to PNG with noise and gamma, decoded by `capture.ps1` (Windows) or `capture_x11.py` (elsewhere), and by `capture_mac.py` when python3 is installed. It also compiles `capture_mac.py`, which never runs off a Mac. Writes scratch images to `tests/tmp/` (gitignored). |
| `npm run test:live` | Not part of `npm test`. Builds a sandbox under `tests/tmp/inject/` with a 5-slot pool and runs the bridge with `--inject` against a real agent CLI: Claude by default, `-- --agent codex` or `-- --agent grok` for the others. Needs that CLI installed and logged in. |

Name a new test `tests/<area>/<name>.test.js` (or `tests/<name>_test.js` at the top level) and `npm test` runs it; do not add it to `package.json`. When you change behaviour, add or extend a test in the matching file. Pure logic belongs in `protocol.js` where `bridge_test.js` can reach it without spawning anything.

## Conventions

- **Lua** uses tabs, `local` everything, and only APIs present in the Forever client. Check against the `forever` branch of [Gethe/wow-ui-source](https://github.com/Gethe/wow-ui-source) before using a new API.
- **JavaScript** uses two-space indent, single quotes, `'use strict'`, CommonJS. The bridge must stay dependency-free: it is installed with `npm link` on machines that may never run `npm install`.
- **Transport constants** (`slots`, `actMax`, `presenceMax`, strip cell size and row counts) live in three places that must agree: `config.example.json`, the top of `Runback.lua`, and `Codec.lua`. See [docs/CONFIGURATION.md](docs/CONFIGURATION.md).
- **Compatibility:** the bridge accepts older strip record formats, older `state.json` layouts, a `config.json` with Claude's settings at the top level, and history with role `claude`. Keep that when changing a format, and note it in your `changes/` fragment.
- **Agents:** everything an agent needs is its entry in `bridge/agents.js` (see "Adding an agent" in [docs/AGENTS.md](docs/AGENTS.md)); `bridge.js` must not know one agent from another. Permission rules are written in Claude Code's syntax everywhere and translated in the agent's `args`. A parser is fed each line of the CLI's stream as parsed JSON and must ignore what it doesn't know: the CLIs add event types between releases.
- **Lists** (exports, config tables, lists in docs) have one entry per line with a trailing comma, so two PRs that each add an entry do not edit the same line. `docs/spec.md` has a blank line between items. The addon `.toc` is one file per line (the format has no commas); new modules go at the end of the load order.
- Comments explain why, not what. Keep the section banners in `Runback.lua` and `bridge.js` in order.

## Pull requests

1. Open an issue first for anything larger than a fix, so the approach can be discussed before you spend time on it.
2. One change per PR. Include the test that shows it works.
3. `npm test` must pass. Say in the PR whether you tried it in the game and on which client build.
4. Update `README.md` and `docs/` when user-visible behaviour changes, and add a release-note fragment (below). Do not edit `CHANGELOG.md`.
5. Evidence goes in the PR body. `VERIFY.md` lists the commands to run and never holds their output. Paste the real tails of `npm ci`, `node tools/safety-ci.js`, `npm test` and `node tools/upgrade-proof.js` in the body under `PROOF OUTPUT:`, with the full head SHA they ran at on the first line. After you push again, re-run and update the SHA and the output.

## Release notes

`CHANGELOG.md` is built at release time; a PR never edits it. A change a player would notice adds one file, `changes/<slug>.md`:

```
### Fixed

- **Bag question no longer lists soulbound items as sellable (backlog 85).** The bags answer skips them.
```

Sections are `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`; each entry is one `- ` line. `changes/README.md` has the details, and `npm test` fails on a fragment that does not parse. Two PRs then add two different files and cannot conflict.

To cut a release, run `npm version minor` (or `patch`, `major`, or an exact version) on a clean `forever` checkout. npm bumps `package.json`, its `version` script runs `node tools/changelog.js release`, which folds every fragment and the old `[Unreleased]` text into a new `## [x.y.z] - date` section, moves the compare links and deletes the fragments, and npm then commits and tags `vX.Y.Z`. `node tools/changelog.js release 1.2.3 --dry-run` shows the section without writing, and `node tools/changelog.js notes 1.2.3` prints a version's text for a release page. The `changelog-guard` job in `.github/workflows/test.yml` checks a pull request that changes `CHANGELOG.md` without a version bump; because that workflow is `workflow_dispatch` only, run `node tools/changelog.js check --base origin/<base>` locally before merging. The addon's `## Version` in `Runback.toc` is not touched by the build; bump it by hand in the release.

## Reporting bugs

Use the bug-report template. The useful details are the client build (shown on the login screen), the last lines of `bridge/bridge.log`, and the output of `/runback diag` in game.
