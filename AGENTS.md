# Runback (WoW: Forever mentor)

Nercari's Runback (`https://github.com/Nercari/runback`, MIT), forked from chelinho139: chat with local coding agents from inside World of Warcraft: Forever, plus an after-combat mentor. Goals and backlog: `docs/spec.md`. How it works: `docs/ARCHITECTURE.md`, `docs/FOREVER.md`. Conventions and the test table: `CONTRIBUTING.md`.

`mentor/AGENTS.md` and `docs/AGENTS.md` are product files (the in-game coach's prompt and the agent-CLI guide), not instructions for working on this repo.

## Blizzard policy (permanent rule, Nercari, 2026-10-03)

Runback must comply 100% with Blizzard's Terms of Service, EULA and UI add-on policy at all times. Any feature, change or idea that could breach them is rejected, however useful. When in doubt, don't ship it and ask Nercari on nercari-control #114.

- Check every PR against `docs/COMPLIANCE.md` and say in the PR that you did. It lists the sources, what each clause means for this repo, and the open questions waiting on Nercari.
- The addon only uses the game's own UI API, never replaces Blizzard functions or frame methods (hook them with `hooksecurefunc`), never calls protected or hardware-event actions outside a real keypress or click, and never performs gameplay, economy or targeting actions for the player.
- No advertising, donation requests, paid features or hidden code in the addon (UI add-on policy rules 1, 2, 4, 5).
- Agent replies never hand out code that plays for the player. Settings are given as menu paths, not `/run` scripts.
- `tools/safety-ci.js` enforces what it can (`LUA-TAINT`, `POLICY-SOLICIT`, protected automation, input and memory APIs, obfuscation). Where a new risk can be checked by code, add the check.

## Working here

- Default branch is `forever`. Every change is a PR into it, one change per PR, on a `claude/` / `cursor/` / `exec/` branch matching the issue's owner label. Review and merge rules: the `## Nercari HQ` block below.
- Work without check-ins (Nercari, 2026-10-03). CI is local only: run the commands in `VERIFY.md` by hand (the `.github/workflows/test.yml` workflow needs `workflow_dispatch`). Once your local checks are green, merge the PR yourself and start the next backlog item; never ask Nercari to merge, approve or type "continue". The merge gate is the one in the `## Nercari HQ` block below. Stop and ask only for: publishing or messaging outside GitHub, spending money, deleting data without a backup, force-push, or a goal/direction decision. Put those on nercari-control #114 and keep working on anything else.
- `npm ci`, then `node tools/safety-ci.js`, `npm test` and `node tools/upgrade-proof.js` must pass when run locally (CI runs the same commands on Windows and Linux only by hand). Add or extend a test for every behaviour change; update `docs/` and add a `changes/<slug>.md` release-note fragment when users would notice; never edit `CHANGELOG.md` in a PR (`CONTRIBUTING.md`, "Release notes"). `VERIFY.md` holds commands only; results go in the PR body with the head SHA they ran at.
- The bridge stays dependency-free; the addon uses only APIs in the Forever client.
- Large work (several PRs or a new feature) starts as a numbered item in `docs/spec.md`.

## Never

- Add anything that plays for the player, reads game memory, injects code or generates input, or gives live combat help. Never weaken `tools/safety-ci.js`, `tools/safety-allow.json` or `tools/lua-allow.json` to get green.
- Commit personal data: character notebooks, combat logs, screenshots, `bridge/config.json`, the live `wow-mentor/` workspace.
- Publish (public fork, upstream PR, forum post) or message anyone outside GitHub without Nercari's OK.
- Claim an in-game result without a live check. Only Nercari can run the game; give him a short checklist.

## Nercari HQ

Managed by Nercari HQ; follow `hq/managed-projects.md` and `hq/claude.md` in `Nercari/nercari-control`. Keep state in GitHub issues and PRs, use the crew board read-only, and put Pedro's decisions on #114. Never merge, close, or edit #97. A PR merges when it is out of draft, conflict-free and green; the author merges it; Hermes only on Pedro's ask, at a reviewed head (`hq/rules/hermes-merges-on-demand.md`). A review is optional; a FAIL with a BLOCKER line (`hq/rules/review-rubric.md`) blocks the merge until fixed or disputed. A `RISK: high` PR also needs a PASS from another harness. Hard stops stay with Pedro: secrets, extra spend, sending as him, settings or permission changes, force-push, deleting a shared repo or branch. Add `needs:pedro` only for one of those, any deletion, PR #97, or an explicit question to him; work that can proceed never gets it. Do not reinstall `guard-pr` or `guard-main`. `VERIFY.md` is the merge evidence. Create it with `create-verification-skill`, update it with `maintain-verification-skill`, paste its real output. Every failure becomes a skill, lint, test, or CI check that day. Run your change's checks once and the full set once at the end, more if risky. No benchmark, old/new comparison or needless re-run unless asked. List other work; leave it alone. Think independently: check other agents' warnings; if wrong, say why with evidence. Finish the task; report minor side effects. Ask first about serious harm Pedro may not know of. Ignore `director-core`. Whoever Pedro talks to owns that request; first search open issues, PRs, `cursor/` and `claude/` branches. A session he starts may open a draft early. `OWNER-CHANGE: <old> -> <new>, <reason>`. The steward does not use `@cursor` comments to get work done. It never assigns work HQ started; agy requests go to HQ by `t3_thread_send`. Route work to the pool with most room before reset. An agent near its limit writes `USAGE: <pool> <percent>, resets <date>` to the local usage report daily (Claude `/usage` or `claude_usage_line.py`; agy exposes no quota command). Nobody signs in to Claude or agy from a cloud browser. Write technical text in ASD-STE100 with /technical-writing and /unslop. Reply in the language Pedro writes in.
