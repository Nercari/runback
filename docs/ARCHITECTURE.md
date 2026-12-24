# Architecture

Two processes that can't talk to each other directly, and how they do anyway.

```
   WoW client (Lua sandbox)                        bridge.js (Node, same machine)
   ┌──────────────────────────┐                    ┌─────────────────────────────┐
   │ Runback addon              │  pixels on screen  │ capture.ps1 / capture_x11.py│
   │  draws message strip ────┼───────────────────▶│ capture_mac.py              │
   │                          │                    │  screen-captures the corner │
   │                          │                    │  decodes → {session,chat,id,│
   │                          │                    │            cwd,flags,name,  │
   │                          │                    │            text}            │
   │                          │                    │        │                    │
   │                          │                    │        ▼                    │
   │                          │                    │  claude / codex / grok      │
   │                          │                    │   (per chat, parallel,      │
   │                          │                    │   resumed; agents.js)       │
   │                          │                    │        │                    │
   │  LoadAddOn(Runback_S…)     │  files on disk     │        ▼                    │
   │  ◀───────────────────────┼────────────────────┤  writes 16 slot Inbox.lua   │
   │  PlaySoundFile(sig/…)    │                    │  (all 200 with no report)   │
   └──────────────────────────┘                    └─────────────────────────────┘
```

## The sandbox

WoW addons cannot open sockets, read files, run programs or receive input from other processes. What they *can* do that reaches outside:

1. Draw pixels. Anything on screen can be captured by another process.
2. Load files that already existed when the client launched, the first time each is used. Files created after launch are not discovered. A file that was already loaded keeps returning the cached content for the rest of the process, even across `/reload` (fonts, sounds, textures) — except addon **Lua code**, which is re-read on `/reload`. These rules were measured on a live Forever client by [wow-forever-codex](https://github.com/0xinuarashi/wow-forever-codex) and match what this project observes.
3. Write SavedVariables — but only on `/reload` or logout, and `ReloadUI()` can only be called from a hardware event (a key or click), never from a timer.

Everything below follows from those three facts.

## Outbound: the pixel strip

`Codec.lua` turns a message into a byte stream and packs it into 3-bit cells:

```
[0xC7 0x1A] [id hi, lo] [len hi, lo] [payload…] [Fletcher-16 s1, s2]
```

Each cell is a 4×4-pixel square drawn with `SetColorTexture`, each channel fully on or off (8 colors). Pure primaries survive any gamma/contrast setting, unlike intermediate levels (a first version used 4 levels per channel and misread under some display settings). 200 cells per row, up to 48 rows, anchored at the top-left of `UIParent` with the frame scaled to `768 / physicalScreenHeight` so one UI unit is exactly one pixel. Capacity ≈ 3.2 KB per frame.

The payload is one or more records separated by `\x1E`, fields by `\x1F`:

```
session \x1F chat \x1F id \x1F cwd \x1F flags \x1F name \x1F [context \x1F] text
```

- `session` — a random token generated when the addon's saved data is created. Message ids restart if the client wipes saved data; the bridge dedups on `(session, id)`.
- `flags` — `n` = start a fresh agent session; `h` = hello (announce the session token, no prompt); `d` = the chat was deleted in game: drop its transcript and agent session, no prompt (the addon keeps the id in `db.forget` and resends it with each hello until the bridge acks); `s` = stop: end this chat's running agent (and drop a queued message), no prompt (sent by the Stop and Ask … instead buttons while a run is stalled; the bridge acks it); `c` = a game-context field sits between `name` and `text`; `allow=Rule1,Rule2` = add permission rules before running; `agent=codex` = run this chat with that agent instead of the bridge's default (absent for chats on the default). The reload outbox stores the allow list as hex text separated by `US`, so `/reload` preserves the same permission grant.
- `context` — only present with the `c` flag (so a separator inside the text can't be mistaken for it): a few lines about the game, character, zone, map coordinates, money, talents, professions, quest log ids and the watched quests with objectives (`Runback.GameContext()`, capped at 1200 bytes; since coordinates change as you move, most messages sent after walking somewhere carry a fresh copy). Every hello carries it (empty when `/runback context off`); a message carries it only when it differs from the last version the bridge acknowledged, and only if it fits next to the text.
- `text` — the message. Item, spell and quest links the player shift-clicked in (`|Hitem:2140:…|h[Fine Longsword]|h`) are expanded before sending: `[Fine Longsword]` stays in the text and the link's tooltip, read off a hidden `GameTooltip` via `SetHyperlink`, is appended in a `--- Linked from the game ---` block. A shared map pin, typed (`/mappin 1420 9.7 63.9`, `/way #1420 9.7 63.9`) or shift-clicked (`|Hworldmap:1420:970:6390|h`), gets the map's name from `C_Map.GetMapInfo`: the text becomes `/mappin 1420 9.7 63.9 (Tirisfal Glades 9.7, 63.9)`, coordinates as typed; an unknown map id leaves it unchanged. A plain message about a rotation, build, talents, specs, spells, abilities or casting is sent with the `rotation` context kind, which adds the spellbook line (`Forever_Known.lua`) for that message only, like a command's context. A question about bags, selling, vendors or junk (and `/ai bags`) is sent with the `bags` kind, which adds the bag contents with count, quality, vendor price and quest flag (`Forever_Bags.lua`, at most 60 items and 1200 bytes).

The strip stays up until the bridge acknowledges the message (see signals) or 40 s pass, then it is re-shown up to three times before the addon gives up on pixels and arms the reload fallback for that message.

`capture.ps1` finds the game window by process name, captures the client area's top-left 800×192 px with GDI (`CopyFromScreen`, DPI-aware), samples the center pixel of each cell, and validates magic, length and checksum. It prints one JSON line per new message and rate-limited warnings when a frame is seen but rejected. `bridge.js` restarts it if it exits. Off Windows, `capture_x11.py` does the same through libX11 (ctypes, no packages): it finds the game's Wine window by its WM_CLASS, grabs the corner from the root window, and searches a few pixels around the origin for the magic so a misaligned window still decodes. On macOS, `capture_mac.py` (from chelinho139/wow-ai, MIT) asks System Events for the game window's bounds, takes the top-left region with `screencapture`, and decodes it with the same rules; it has no dependencies beyond python3. It is unverified in game ([INSTALL-MACOS.md](INSTALL-MACOS.md)).

Exclusive fullscreen blocks GDI capture; borderless/windowed works. HDR was not tested. On Linux, Wayland sessions block reading other windows, and a compositor that unredirects the game window can hand back a black or stale frame (`capture.keepComposited` asks it not to).

## Inbound: load-on-demand slots

`install-slots.js` creates `Runback_S001` … `Runback_S200`, each a `## LoadOnDemand: 1` addon with a single `Inbox.lua`. `C_AddOns.LoadAddOn` reads that file from disk at load time; each slot can be loaded once per UI session, and `/reload` unloads them all.

The bridge doesn't know which slot the game will load next, but it knows which ones it can still load: the addon reports the last slot it loaded and its poll cadence on the strip (`slot=NNN;poll=60|120`), and every publish writes the same content to the 16 slots after the one it has loaded *by then*. That last part matters: the strip only carries the slot while a message is unacknowledged, and the addon keeps loading one slot per poll while a reply is pending (every 60 s with the sound channel, every 120 s without, after the first five minutes that the 16-slot window already covers). So the bridge moves the window by the polls that cadence predicts during a run (a chat run or a module job such as council or the coach card), which keeps a 30-minute run's reply inside it. With no report (an addon before #144, or one that has not loaded a slot since login) it writes all 200, and a `/reload` (the game writing SavedVariables) writes all 200 again before the next poll, since the pool restarts at slot 1. The content is the latest status of every chat:

```lua
Runback_SlotData = {
  ts = "...", now = <bridge epoch seconds>, cwd = "<the bridge's default folder>",
  agent = "claude", agents = { "claude", "codex", "grok" },   -- the default agent, and the ones the bridge knows
  replies = { { chat = "...", id = 12, status = "working"|"done"|"error", text = "...", cwd = "...", session = "<agent session id>", agent = "codex", denied = { "WebSearch" } }, … },
  map = { epoch = "...", version = 3, layers = { … } },  -- the agent's map layers (docs/MAP.md): for a while after they change and after every hello
  restore = { token = "...", chats = { … } },   -- only right after a saved-data reset
}
```

The addon loads a fresh slot on a schedule after each send (5, 10, 16, 24, 34, 46, 60, 80, 100, 130, 160, 200, 240, 300 s, then every 60 s) or immediately when the readiness signal fires. A slot poll matches replies by `(chat, id)` against each chat's pending message. `now` lets the addon know when the bridge last wrote anything (the two clocks are the same machine).

The same content is written to `Runback/Inbox.lua`, which the game reads on `/reload` — the fallback path and the only path in `mode reload`.

## Signals: the empty-wav trick

`PlaySoundFile(path)` returns whether the file will play. An empty file won't; a valid one will; a file that has never been loaded is read fresh. So a pre-made empty `.wav` is a one-shot flag the bridge can raise at any time and the addon can poll for free:

| Files | Raised when |
|---|---|
| `sig/NNN.wav` | reply NNN is ready → load a slot now instead of waiting for the schedule |
| `ack/NNN.wav` | the bridge received message NNN → take it off the strip |
| `act/NNN/kk.wav` | the agent's k-th action on message NNN → live "14 actions, last 6 s ago" without spending a slot |
| `presence/kkkk.wav` | every 30 s while the bridge runs → the status light; the bridge keeps the 50 files ahead of its counter empty so the addon can't run ahead |
| `ctl/empty.wav`, `ctl/valid.wav` | never change; at login the addon checks that empty reads as unplayable and valid as playable, and disables the whole mechanism if not |

`NNN = ((id − 1) mod 200) + 1`. A raised file stays playable for the rest of the client process even if the bridge empties it again, so every consumer treats an unexpected "already valid" as unreliable and falls back to slot polling. With the sound channel off, the addon still works: replies come from the scheduled slot polls, on a sparser schedule (5, 15, 30, 60, 120, 180 and 300 s after sending, then every 2 minutes, instead of 14 polls in the first 5 minutes and one a minute after), and no slot is spent while idle: an idle read would only repeat the bridge's last write (the slot's `now` is when the bridge last published, not when it was read). The light's timing follows the mode: with beats the bridge is heard from every 30 s, so 90 s of silence is "stale" and 5 minutes is "down"; without them the windows are 12 and 22 minutes while a reply is pending, and past 12 minutes while idle the light turns grey ("not checked while idle") and Send stays available, since the first poll after sending checks the bridge (`/runback diag` shows which mode is active and the slots used per reply and per hour). Some clients report an empty file as playable — the self-test catches that and the addon runs in this slot-only mode for the whole session.

## Bridge

`bridge.js` (zero dependencies), with the pure protocol code in `protocol.js` (strip records, slot files, folders, dedup; unit-tested in `tests/bridge_test.js`) and the agents in `agents.js` (one entry per CLI: the command line for a run, how the prompt is handed over, and a parser that turns its output stream into progress lines, a session id and the reply; unit-tested in `tests/agents_test.js` against each CLI's documented stream format):

- **Inputs:** capture lines; the SavedVariables outbox (fallback, written on `/reload`); `--inject` for tests.
- **Dedup:** `state.handled[session]` is a set of ids; older single-number state is migrated.
- **Folders:** the default folder is `--project`, else the folder the bridge was started from (the `runback` command, see README), else `defaultCwd` in the config, else the mentor workspace (a broad start or configured folder such as Documents is skipped); it is reported to the addon as `cwd` in every slot file. A chat's folder is resolved against it (`realms` → `<default>\realms`; empty = the default). The agents keep sessions per project folder, so `state.json` remembers the folder each session ran in and a chat that changed folder starts a new session.
- **Agents:** `agent` in the config is the default; a record's `agent=` flag overrides it for that chat. Unknown names get an error reply listing the known ones; an agent whose CLI isn't installed gets one saying so (`agents.resolveCommand` looks in the installer's folder, on the `PATH`, and behind npm's `.cmd` launchers, which it unwraps to the script or native binary they run rather than going through `cmd.exe`). `state.json` remembers the agent of each session next to its folder, and a chat that changed agent starts a new session. Every slot file names the default agent, the agents installed on the bridge PC (all of them when none is found; re-checked at most once a minute) and the models each offers (`agents.<id>.models`), so the addon can fill the AI picker, validate `/runback agent` and label the bubbles. A `model=` flag picks one of those models for that run and is refused when it isn't on the list; every reply record names the agent that wrote it. See [AGENTS.md](AGENTS.md) for what each CLI is run with.
- **Jobs:** one agent process per chat, up to `maxParallel` at once, queued per chat beyond that. Claude: `claude -p --output-format stream-json --verbose --permission-mode … --allowedTools … [--resume <id>]`, prompt on stdin; Codex: `codex exec --json -C <folder> --sandbox … [resume <id>] -`, prompt on stdin; Grok: `grok --output-format streaming-json --cwd <folder> --prompt-file … [-r <id>]`. The agent's parser turns its events into progress lines (`edit player.gd`, `$ npm test`) and heartbeat files; its final message becomes the reply. Session ids are stored per chat id in `state.json`, so resuming survives an addon data reset; a tool-free turn (translation) has its own key there and never resumes a session with tools. A run that outlives `timeoutMs` is killed with its whole process tree.
- **Permissions:** a refused tool (Claude's `permission_denials` in the result, a Grok `tool_call_update` whose status says so) is turned into an allowlist rule (`Bash(<first word>:*)` or the tool name, in Claude's syntax for every agent) and sent along as `denied`; an `allow=` flag on a later message merges them into that agent's `allowedTools` in `config.json`, including through the reload outbox. Codex has no allowlist: a `command_execution` it declined is named at the end of the reply instead.
- **Game context:** the latest context field received is kept in `state.json` (`context`), an empty one clears it. While one is held and `gameContext` in the config isn't `false`, every run gets `protocol.systemPrompt(context, primer)` (as `--append-system-prompt` for Claude and Grok; at the top of the prompt, marked as context, for Codex, in full on a new session and without the primer on a resumed one): a short note that the user is in WoW talking through the addon, the context lines, what the `[Name]` links and the "Linked from the game" block mean, and the addon/macro primer (`primerFile`, default `docs/WOW-ADDON-PRIMER.md`, read fresh each run). No context, nothing appended, primer included.
- **Transcripts:** every prompt and reply (with the agent that wrote it) is appended to `transcripts.json` per chat. The first message from an unknown session token means the addon's saved data is fresh, so the next three publishes carry a `restore` bundle (up to 16 chats, 40 messages each) addressed to that token; the addon imports chats it doesn't have.
- **Publishing:** final results immediately; progress throttled to one write per 3 s.

`supervisor.js` restarts the bridge 3 s after any exit. `npm start` / `start.ps1` run it in the current terminal; `start-window.cmd` opens its own console window (a `.cmd` running inline would make Ctrl+C trigger cmd's "Terminate batch job?" prompt).

## Addon

`Runback.lua` is a single file; sections in order: helpers, reload fallback, pixel strip, signals and slots, game context and links, sending, chats, rendering, UI, slash commands, events. `tests/addon_test.js` runs it in a Lua VM with a stub client (`tests/wow_stub.lua`) through a whole session: login, hello, a message decoded off the strip, a slot reply, Allow, restore.

- **Chats:** `db.chats[]` with id, name, cwd, agent (empty = the bridge's default), history, pendingId, unread, draft. A chat named `Chat N` takes its title from the first message. Deleting the last chat resets it instead. History entries are `{ role = "user"|"assistant"|"system", text, id, t, agent }`; entries saved as role `claude` by older versions are read as assistant replies from Claude.
- **Transcript:** a scroll frame of message bubbles (accent bar + colored label per role, timestamp, wrapped body); clicking a message opens a copy box, since FontStrings can't be selected. The working bubble shows elapsed time, heartbeat counts and the latest progress lines.
- **Windows:** main frame (a minimize button and Esc collapse it to the mini bar; Esc is caught in `OnHide` unless the whole UI is hiding), a mini bar with the status light and unread/working badge, and rename, folder and agent `StaticPopup`s (also reachable from the menu that opens when a chat row is right-clicked).
- **Game context and links:** `GameContext()` asks the client about the build, character, zone, money, talents and skill lines, each call wrapped so a missing API just leaves its line out. `ExpandLinks()` rewrites `|H…|h[Name]|h` links in a message before it is sent (see the record format above). Shift-clicked links reach the addon's input box through a `hooksecurefunc` on `ChatFrameUtil.InsertLink` (the Forever client uses the modern chat code; every shift-click, from bags, spellbook or quest log, ends there; the old `ChatEdit_InsertLink` global is hooked instead only where the new one is missing), which only inserts when that box has keyboard focus, so shift-click elsewhere keeps its normal meaning.
- **Game chat:** by default only the reply's `TL;DR:` block is printed under `[Codex · name]` (whichever agent answered): the system prompt asks every agent to end its reply with one, `protocol.splitSummary` pulls it out in the bridge, and the slot record carries it as `summary` next to the full `text` (without one the addon prints the reply's first two lines). `/runback echo full` prints the whole reply line by line instead. Both come with `[reply]`/`[open]` hyperlinks (`|Hrunback:…|h`, handled via `hooksecurefunc("SetItemRef")`). `/ai`, `/ask`, `/runback` and the old `/wow-claude` are aliases of `/runback`; free text is sent as a message, and a line whose first word is a subcommand only runs it when the rest fits that subcommand (nothing after `delete`, one word after `agent`, `on`/`off` after `context`), so `/ai delete the unused imports` is a message. The addon never replaces a Blizzard function or a method on a Blizzard frame (that taints the game's secure code, and the game then blocks the player's own typed `/cast`, `/run` or settings and blames the addon); it only hooks them with `hooksecurefunc`. So `/r` is always the game's own whisper reply, and the `[reply]` link is how you answer the agent from the game chat.
- **Reload fallback:** `ReloadUI()` needs a hardware event, so "auto" reload is a hidden keyboard-capturing frame with `SetPropagateKeyboardInput(true)` that reloads on the player's next keypress once the interval has elapsed. Only armed when pixels or slots can't work.

## Limits and known issues

- The client's saved-data wipe (observed on the beta) is outside the addon's control; recovery depends on the bridge having been running.
- 200 slots per UI session. Each reply costs one slot when the readiness signal works; without it, 5 for a 2-minute reply and 11 for a 12-minute one (`tests/forever/addon_slot_budget.test.js`); `/runback reload` resets the pool.
- A raised signal file stays "valid" in the client until a full restart, so slot numbers that wrap around (every 200 messages) lose the cheap signals until then. Self-detected.
- Message capacity ≈ 3.2 KB per send; longer text is refused with a hint.
- Replies are published in full (a ~3 KB message can produce a 60 KB reply; that is fine for a slot file). The bridge-side transcript keeps the first 4000 characters of each message, and a restore sends back the last 40 messages per chat at 2000 characters each.
- Windows, or Linux with the game under Wine on X11 (see [INSTALL-LINUX.md](INSTALL-LINUX.md)). macOS is untested.
